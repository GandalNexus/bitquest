// Vitest global setup, kept light: Phase 0 unit tests target the
// pure functions of the domain layer (src/lib/bitquest/).
// Prisma mocks will be added in Phase 1 for integration tests.

// Avoids useless logs during test runs.
if (typeof globalThis !== "undefined") {
  // Placeholder for future polyfills or matcher extensions.
}

export {};
