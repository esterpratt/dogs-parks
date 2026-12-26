import {
  cli,
  STAGING_REF,
  assertStaging,
  queryStaging,
  savePrivate,
} from "./runtime.mjs";

// Deploy the required handlers with gateway JWT checks enabled. The deletion
// handler verifies the user session; the worker and push webhook require the
// staging service-role bearer. Push delivery additionally requires FCM credentials.
const handlers = ['delete-user', 'process-dog-storage-jobs', 'send-push-notification'];
assertStaging();
const ready = queryStaging(
  "SELECT to_regprocedure('public.api_prepare_account_erasure(jsonb,public.app_platform,integer)') IS NOT NULL AS ready;",
)[0].ready;
if (!ready) {
  throw new Error("Account-erasure migration must exist before deployment");
}
cli([
  "functions",
  "deploy",
  ...handlers,
  "--project-ref",
  STAGING_REF,
  "--use-api",
  "--output-format",
  "json",
]);
const result = cli([
  "functions",
  "list",
  "--project-ref",
  STAGING_REF,
  "--output-format",
  "json",
]);
if (
  result.functions.length !== handlers.length ||
  result.functions.some((handler) => !handler.verify_jwt || !handlers.includes(handler.slug ?? handler.name))
) {
  throw new Error(
    "Unexpected staging function inventory or gateway authentication",
  );
}
savePrivate("function-deployment.json", result.functions);
console.log(
  "The three release handlers are deployed; gateway JWT checks remain enabled.",
);
