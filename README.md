# Pourwright

Split it. Pour it. Keep it.

A free web tool that turns an STL model into a two-part printable mold for wax and soap. Your model never leaves your browser.

Current status
Milestone 1 (load, view, export STL) is complete; mold generation (parting plane, pour channel, alignment keys) is in development for upcoming milestones.

Run it locally
  npm ci – install dependencies
  npm run dev – start the development server
  npm test – run tests
  npm run build – build for production

Deploy
  GitHub Pages via the included workflow. One-time setup required: in the repository Settings → Pages, set Source to "GitHub Actions". The site is served under /pourwright/ (Vite base), so the URL is https://<your-username>.github.io/pourwright/.

License
  MIT – see LICENSE.