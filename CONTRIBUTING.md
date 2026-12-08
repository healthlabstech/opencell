# Contributing

Thank you for helping. This project is small, so a clear issue or a small pull request is the best way in.

## Ways to help

- **Report a bug.** Use the bug template. Say what you did, what you expected and what happened, and include the browser or server log if you have one.
- **Suggest a feature.** Use the feature template and describe the problem first.
- **Improve the words.** The interface should be understood by someone new to biology. If a sentence is hard to follow, fix it.
- **Add a test.** Especially for the server and gateway.

## Set up

```bash
git clone https://github.com/healthlabstech/opencell
cd opencell
npm install
npm run dev            # http://localhost:4330
```

The interface needs a CellGemma server to run live predictions. See [docs/CONNECT.md](docs/CONNECT.md). The Simulations, Benchmarks and Privacy pages need nothing.

For the Python parts:

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r gateway/requirements.txt
python -m pytest gateway/tests
# the server tests need PyTorch only for the live ones:
pip install -r server/requirements.txt
cd server && python -m pytest -m "not live and not network"
```

## Before you open a pull request

```bash
npm test                              # page logic (vitest)
npx playwright test --project=desktop # browser tests with stand-in servers
python -m pytest gateway/tests
```

- Keep a change focused. One idea per pull request.
- Add or update a test for behaviour you change.
- Do not add a runtime dependency without saying why.
- Write for people. Plain words, short sentences. No claims that a prediction is true or that the tool is certified or compliant.
- Never commit keys, tokens or real user data.

## Pull request checklist

The template asks for: what changed, why, how you checked it, and screenshots for anything visual.

## Licence

By contributing you agree that your work is licensed under the Apache License 2.0, the same as the project.
