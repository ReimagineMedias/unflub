/**
 * The three performance numbers on the home page.
 * Keep them in step with docs/performance.md ("In everyday use"): memory is both processes of an installed copy in daily
 * use on the development laptop, not the never-used engine the CI idle check measures.
 */
export const PERFORMANCE = {
  measuredOn: "Measured in everyday use on a high-end laptop. CI holds the engine to its limits on standard 4-core cloud machines.",
  stats: [
    { value: "0.1", unit: "ms", label: "to decide whether a word needs fixing" },
    { value: "~45", unit: "MB", label: "of memory while it waits in the background" },
    { value: "~0", unit: "%", label: "CPU while you aren't typing" },
  ],
} as const;
