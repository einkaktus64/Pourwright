# Pourwright

Split it. Pour it. Keep it.

A free web tool that turns an STL model into a two-part printable mold for wax and soap. Your model never leaves your browser.

## Current status

Milestone 1 (load, view, export STL) is complete; mold generation (parting plane, pour channel, alignment keys) is in development for upcoming milestones.

## Run it locally

```sh
npm ci
npm run dev
npm test
npm run build
```

## Run with Docker

A small production image serves the static app through Nginx. No Node.js runtime or database is needed.

```sh
docker compose up -d
```

Open [http://localhost:8080](http://localhost:8080). To stop it:

```sh
docker compose down
```

You can also run the published image directly:

```sh
docker run --rm -p 8080:8080 ghcr.io/einkaktus64/pourwright:latest
```

The published image is multi-architecture: `linux/amd64`, `linux/arm64`, and `linux/arm/v7` for compatible Raspberry Pi installations. Docker automatically selects the matching architecture. On a Raspberry Pi, use a 64-bit OS for the `arm64` image when possible.

The Docker image is built and published to GitHub Container Registry on pushes to `main` and version tags. Pull requests build the image for validation without publishing it.

## Deploy to GitHub Pages

GitHub Pages is still supported via the included workflow. One-time setup required: in repository Settings → Pages, set Source to "GitHub Actions". The site is served under `/pourwright/`, so the URL is https://<your-username>.github.io/pourwright/.

## License

MIT – see LICENSE.
