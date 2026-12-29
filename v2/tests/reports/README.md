# Sample test reports

Real reports of a small made-up shop, one for each runner, made on 2026-12-29 for
[#154](https://github.com/Rajnish-J/ADLC/issues/154). Tests of the report readers use them. Only the paths were changed.

Each runner had the same kinds of tests: one that passes, one with a wrong value, one with an error, one that is skipped,
one that passes at the second try, and a file that cannot be loaded. Playwright has no file that cannot be loaded.

| File                                | Made by                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `vitest.json`, `vitest.xml`         | Vitest, `--reporter=json` and `--reporter=junit`                                                                                           |
| `jest.json`                         | Jest, `--json --outputFile --testLocationInResults`. Its test file retries every test up to twice                                          |
| `playwright.json`, `playwright.xml` | Playwright 1.63, `--reporter=json,junit`, one retry                                                                                        |
| `playwright-trace.zip`              | The trace of "pays for the cart", without its screenshots. It holds a request body and a cookie on purpose: a reader must not pass them on |
| `pytest.xml`                        | pytest 9.2, `--junitxml -o junit_family=xunit1 --reruns 1 --continue-on-collection-errors`                                                 |
| `pytest-broken.xml`                 | pytest 9.2, `--junitxml`, stopped by a file that cannot be loaded                                                                          |
