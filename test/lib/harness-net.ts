// The harness's cleanup net, registered where a hook reaches every file.
//
// `test/lib/harness.ts` tracks the harnesses a case created and never disposed. The hook
// that ends them cannot live in that module: Bun attaches a hook registered in an imported
// module to the file that imports it first, so a hook written there would clean one test file
// and leave the other twenty to leak into each other's `running()` assertions. A preload's
// hook is the one that runs after every case in every file, which is what this is
// (`bunfig.toml`).
//
// It runs after the case's own body, so a case that asserts on the process registry still
// sees its own children, and after `./temp-root.ts` installed the run's temp root, so loading
// the harness here cannot see an unredirected one.

import { afterEach } from "bun:test"
import { disposeAbandoned } from "./harness.ts"

afterEach(disposeAbandoned)
