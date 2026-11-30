# CO Chess decisions and milestone log

## M0 tooling

The seed, validator, and tests run directly in Node through tsx and Vitest. Next.js and its peer dependencies are installed for the App Router, with application routes deferred to M1. A direct Node pipeline keeps graph generation independent of a running web application.

Use the npm lockfile and strict TypeScript for repeatable installs and static checks. Local credentials and response caches are gitignored.
