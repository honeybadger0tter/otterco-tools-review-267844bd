export const COMPUTE_ORIGIN = "https://compute.otterco.co";

export function publicComputeIndexing(env: {
  OTTERCO_COMPUTE_ENVIRONMENT?: string;
  PUBLIC_APP_URL?: string;
} = {
  OTTERCO_COMPUTE_ENVIRONMENT: process.env.OTTERCO_COMPUTE_ENVIRONMENT,
  PUBLIC_APP_URL: process.env.PUBLIC_APP_URL,
}) {
  return env.OTTERCO_COMPUTE_ENVIRONMENT === "production" && env.PUBLIC_APP_URL === COMPUTE_ORIGIN;
}
