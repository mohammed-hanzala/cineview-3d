/** A tiny Prometheus-format registry. Enough for request rates, latency and a few gauges without another dependency. */

type Labels = Record<string, string>;

const escapeLabel = (value: string): string => value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');

function labelKey(labels: Labels): string {
  return Object.keys(labels)
    .sort()
    .map((name) => `${name}="${escapeLabel(labels[name] as string)}"`)
    .join(",");
}

const braces = (key: string): string => (key ? `{${key}}` : "");

class Counter {
  private readonly values = new Map<string, number>();
  constructor(
    readonly name: string,
    readonly help: string,
  ) {}
  inc(labels: Labels = {}, by = 1): void {
    const key = labelKey(labels);
    this.values.set(key, (this.values.get(key) ?? 0) + by);
  }
  get(labels: Labels = {}): number {
    return this.values.get(labelKey(labels)) ?? 0;
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const [key, value] of this.values) lines.push(`${this.name}${braces(key)} ${value}`);
    return lines;
  }
}

class Gauge {
  private value = 0;
  constructor(
    readonly name: string,
    readonly help: string,
  ) {}
  set(value: number): void {
    this.value = value;
  }
  add(by: number): void {
    this.value += by;
  }
  get(): number {
    return this.value;
  }
  render(): string[] {
    return [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`, `${this.name} ${this.value}`];
  }
}

class Histogram {
  private readonly series = new Map<string, { buckets: number[]; sum: number; count: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
    readonly bounds: number[],
  ) {}
  observe(value: number, labels: Labels = {}): void {
    const key = labelKey(labels);
    let entry = this.series.get(key);
    if (!entry) {
      entry = { buckets: this.bounds.map(() => 0), sum: 0, count: 0 };
      this.series.set(key, entry);
    }
    this.bounds.forEach((bound, index) => {
      if (value <= bound) entry.buckets[index] = (entry.buckets[index] as number) + 1;
    });
    entry.sum += value;
    entry.count += 1;
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const [key, entry] of this.series) {
      const prefix = key ? `${key},` : "";
      this.bounds.forEach((bound, index) => lines.push(`${this.name}_bucket{${prefix}le="${bound}"} ${entry.buckets[index]}`));
      lines.push(`${this.name}_bucket{${prefix}le="+Inf"} ${entry.count}`);
      lines.push(`${this.name}_sum${braces(key)} ${entry.sum}`);
      lines.push(`${this.name}_count${braces(key)} ${entry.count}`);
    }
    return lines;
  }
}

export class Metrics {
  readonly httpRequests = new Counter("cineview_http_requests_total", "HTTP requests by method, route and status.");
  readonly httpDuration = new Histogram("cineview_http_request_duration_seconds", "HTTP request latency.", [
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
  ]);
  readonly socketConnections = new Gauge("cineview_socket_connections", "Open Socket.IO connections.");
  readonly socketEvents = new Counter("cineview_socket_events_total", "Socket.IO events by kind (join, leave, rejected, rate_limited).");
  readonly deltasPublished = new Counter("cineview_seat_deltas_published_total", "Seat delta messages broadcast.");
  readonly sweeperRuns = new Counter("cineview_sweeper_runs_total", "Hold sweeper runs by result (ok, error).");
  readonly holdsReleased = new Counter("cineview_holds_released_total", "Seats freed by the hold sweeper.");
  readonly process = new Gauge("cineview_process_resident_memory_bytes", "Resident memory of the API process.");

  render(): string {
    this.process.set(process.memoryUsage().rss);
    const parts = [
      this.httpRequests,
      this.httpDuration,
      this.socketConnections,
      this.socketEvents,
      this.deltasPublished,
      this.sweeperRuns,
      this.holdsReleased,
      this.process,
    ];
    return `${parts.flatMap((part) => part.render()).join("\n")}\n`;
  }
}
