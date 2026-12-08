# Launch video

The 39-second OpenCell launch film, made with [HyperFrames](https://github.com/heygen-com/hyperframes) (HTML and GSAP rendered to MP4).
It follows "start with why": a belief, the problem, the product doing one real task, and the claim.
Everything on screen is real: the screenshots in `assets/ui-*.png` are the app showing a real Panobinostat run on an A549 control cell, and the gene list is from `public/data/hero-sample.json`.

- `index.html` mounts six scenes from `compositions/`: why, wall, belief, product, claim, end.
- To change a line, edit the text in the scene file. Scene timing is on each host in `index.html`.

```bash
npx hyperframes preview            # live preview
npx hyperframes check              # lint and layout checks
npx hyperframes render -o out/launch.mp4
ffmpeg -i out/launch.mp4 -an -c:v libx264 -crf 22 -movflags +faststart ../public/media/launch.mp4
```
Requires Node 22.19 or newer and FFmpeg. The first render downloads a headless Chrome.
