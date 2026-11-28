import { resolveEnvironment } from "./resolver.ts";
import type { ResolverCatalog, ResolverInput, WorkflowEvidence } from "./types.ts";

export function diagnosticCommands() {
  return [
    "sw_vers -productVersion",
    "uname -m",
    "xcode-select -p",
    "xcodebuild -version",
    "xcodebuild -showsdks",
    "xcrun simctl list runtimes -j",
    "xcrun simctl list devices available",
  ].join("\n");
}

const version = /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/;
const runner = /^(?:macos-\d{2}(?:-(?:intel|arm64|large|xlarge))?|xcode-27)$/;
const appPath = /^\/Applications\/Xcode[-_]\d{1,3}(?:\.\d{1,3})*(?:[-_][a-zA-Z0-9]+)*\.app(?:\/Contents\/Developer)?$/;
const buildId = /^\d{2,3}[A-Za-z]\d{1,7}[A-Za-z]?$/;
const imageVersion = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;

function validPin(pin: WorkflowEvidence) {
  return Boolean((pin.iosRuntime === undefined || version.test(pin.iosRuntime)) && version.test(pin.sdk) && version.test(pin.xcodeVersion) &&
    runner.test(pin.runsOn) && appPath.test(pin.xcodePath) && buildId.test(pin.xcodeBuild) && imageVersion.test(pin.imageVersion));
}

function formatWorkflow(pin: WorkflowEvidence) {
  if (!validPin(pin)) return null;
  const lines = [
    pin.iosRuntime ? "name: Verify Xcode and iOS simulator" : "name: Verify Xcode and iOS SDK",
    "",
    "on:",
    "  workflow_dispatch:",
    "",
    "permissions: {}",
    "",
    "jobs:",
    "  verify-environment:",
    "    # The label can advance. The job checks the exact image version before checking Xcode.",
    `    runs-on: ${JSON.stringify(pin.runsOn)}`,
    "    env:",
    `      EXPECTED_IMAGE_VERSION: ${JSON.stringify(pin.imageVersion)}`,
    `      XCODE_PATH: ${JSON.stringify(pin.xcodePath)}`,
    `      EXPECTED_XCODE: ${JSON.stringify(pin.xcodeVersion)}`,
    `      EXPECTED_BUILD: ${JSON.stringify(pin.xcodeBuild)}`,
    `      EXPECTED_IOS_SDK: ${JSON.stringify(pin.sdk)}`,
    ...(pin.iosRuntime ? [`      EXPECTED_IOS_RUNTIME: ${JSON.stringify(pin.iosRuntime)}`] : []),
    `      EXPECTED_ARCHITECTURE: ${JSON.stringify(pin.architecture === "x64" ? "x86_64" : "arm64")}`,
    "    steps:",
    "      - name: Verify the installed tools",
    "        shell: bash",
    "        run: |",
  ];
  const commands = [
    "set -euo pipefail",
    `fail() { printf '%s\\n' "$1" >&2; exit 1; }`,
    "[[ \"${ImageVersion:-}\" == \"$EXPECTED_IMAGE_VERSION\" ]] || fail 'Runner image differs from the reviewed release. Check the Set up job log and current inventory.'",
    `[[ "$(uname -m)" == "$EXPECTED_ARCHITECTURE" ]] || fail 'Runner architecture differs from the reviewed image.'`,
    `case "$XCODE_PATH" in`,
    `  *.app) export DEVELOPER_DIR="$XCODE_PATH/Contents/Developer" ;;`,
    `  *) export DEVELOPER_DIR="$XCODE_PATH" ;;`,
    "esac",
    `[[ -d "$DEVELOPER_DIR" ]] || fail 'The expected Xcode bundle is missing. Check the current runner inventory.'`,
    `installed="$(xcodebuild -version)" || fail 'Could not read the installed Xcode version.'`,
    `printf '%s\\n' "$installed"`,
    `/usr/bin/grep -Fxq "Xcode $EXPECTED_XCODE" <<< "$installed" || fail 'The installed Xcode version differs.'`,
    `/usr/bin/grep -Fxq "Build version $EXPECTED_BUILD" <<< "$installed" || fail 'The installed Xcode build differs.'`,
    `sdks="$(xcodebuild -showsdks)" || fail 'Could not list the installed SDKs.'`,
    `printf '%s\\n' "$sdks"`,
    `sdk_ids="$(/usr/bin/awk '{for (i=1; i<NF; i++) if ($i == "-sdk") print $(i+1)}' <<< "$sdks")"`,
    pin.iosRuntime ? `for sdk in "iphoneos$EXPECTED_IOS_SDK" "iphonesimulator$EXPECTED_IOS_SDK"; do` : `for sdk in "iphoneos$EXPECTED_IOS_SDK"; do`,
    `  /usr/bin/grep -Fxq "$sdk" <<< "$sdk_ids" || fail "Expected SDK $sdk is missing."`,
    `done`,
  ];
  if (pin.iosRuntime) commands.push(
    `runtimes="$(xcrun simctl list runtimes -j)" || fail 'Could not list simulator runtimes for the selected Xcode.'`,
    `printf '%s\\n' "$runtimes"`,
    `availability="$(/usr/bin/osascript -l JavaScript - "$EXPECTED_IOS_RUNTIME" "$runtimes" <<'JXA'`,
    "function run(argv) {",
    "  var runtimes = JSON.parse(argv[1]).runtimes;",
    "  var prefix = 'com.apple.CoreSimulator.SimRuntime.iOS-';",
    "  for (var i = 0; i < runtimes.length; i++) {",
    "    var runtime = runtimes[i];",
    "    if (runtime.identifier.indexOf(prefix) === 0 && runtime.version === argv[0] && runtime.isAvailable === true) {",
    "      return 'available';",
    "    }",
    "  }",
    "  return 'missing';",
    "}",
    "JXA",
    `)" || fail 'Could not verify the simulator inventory.'`,
    `[[ "$availability" == available ]] || fail "Expected iOS runtime $EXPECTED_IOS_RUNTIME is missing or unavailable for this Xcode."`,
  );
  return [...lines, ...commands.map((line) => `          ${line}`)].join("\n") + "\n";
}

export function workflowYaml(input: ResolverInput, catalog: ResolverCatalog, rowId: string, asOf?: string) {
  const row = resolveEnvironment(input, catalog, { asOf }).rows.find(({ id }) => id === rowId);
  return row?.location === "hosted" && row.workflow ? formatWorkflow(row.workflow) : null;
}
