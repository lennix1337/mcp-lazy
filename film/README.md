# The film

20 seconds, a loop, made with [Bloodshot](https://github.com/anomalyco/bloodshot): the pictures and the sound are a Blood program, with no video, image or audio file as input.

| File | What it is |
|---|---|
| `film.mp4` | 1080p, 60 frames per second, with sound |
| `loop.webp` | the same film without sound, for the README |
| `mcp_lazy/` | the program: `main` (scenes), `ink` (drawing), `sound` (soundtrack) |
| `fonts/` | Anton and JetBrains Mono, both under the SIL Open Font License |

The numbers on screen are the ones in the main README.

## Render it again

On a Mac with Apple silicon, from the root of this repository, with `ffmpeg` in the path. It was made with Bloodshot at commit `66d4c0d`.

```sh
git clone https://github.com/anomalyco/bloodshot
cp -R film/mcp_lazy bloodshot/src/examples/studies/
cd bloodshot
./scripts/bloodshot build mcp_lazy
./target/mcp_lazy --lint --loop
./target/mcp_lazy --preset print --crf 13 --no-verify -o master.mp4
./scripts/bloodshot qa --video master.mp4 --seam
```

`--lint` reports only `motion` findings: things that enter or change in one frame, on the beat. They are intended, and `--no-verify` renders with them.

```sh
ffmpeg -i master.mp4 -c:v libx264 -preset slow -b:v 3000k -pass 1 -pix_fmt yuv420p -an -f null /dev/null
ffmpeg -i master.mp4 -c:v libx264 -preset slow -b:v 3000k -pass 2 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart ../film/film.mp4
ffmpeg -i master.mp4 -an -vf fps=30,scale=960:540:flags=lanczos:in_color_matrix=bt709:out_color_matrix=bt601:out_range=tv,format=yuv420p -c:v libwebp_anim -quality 82 -compression_level 5 -loop 0 ../film/loop.webp
```
