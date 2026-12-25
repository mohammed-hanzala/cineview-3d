# Per-movie trailers

Put `<movie-slug>.mp4` here (for example `starlight-meridian.mp4`) and run `pnpm db:seed`; the movie's seat view then plays that file on the screen.
Or convert any video with `pnpm trailer ./my-video.mov starlight-meridian` (needs ffmpeg).

Movies without a file fall back to `apps/web/public/trailer.mp4`, then to the animated demo.
Use only footage you have the rights to play.
