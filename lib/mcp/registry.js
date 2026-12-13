/** MCP tool definitions, profiles and scope filtering. */

import { spectreFields } from '../watch/checker.js'

const OBJECT = (properties = {}, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const STRING = (description, extra = {}) => Object.assign({ type: 'string', description }, extra)
const INTEGER = (description, extra = {}) => Object.assign({ type: 'integer', description }, extra)
const BOOLEAN = (description) => ({ type: 'boolean', description })

const RO = { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
const RO_OW = { readOnlyHint: true, idempotentHint: true, openWorldHint: true }
const WRITE = { destructiveHint: false, idempotentHint: false, openWorldHint: true }
const WRITE_IDEMPOTENT = { destructiveHint: false, idempotentHint: true, openWorldHint: true }
const DESTRUCTIVE = { destructiveHint: true, idempotentHint: false, openWorldHint: true }
const DESTRUCTIVE_IDEMPOTENT = { destructiveHint: true, idempotentHint: true, openWorldHint: true }

/**
 * Every tool that acts on a runtime names the one it means. Without these the
 * call lands on whichever runtime happens to be live, which is ambiguous as
 * soon as two connections run at once.
 */
const RUNTIME_REF = {
  connection: STRING('Connection id or name; defaults to the live runtime.'),
  runtime: STRING('Runtime id; defaults to the live runtime.'),
}

export const SCOPES = ['readOnly', 'standard', 'admin']
export const PROFILES = ['readonly', 'core', 'extended']

export const TOOLS = [
  // -- inspection ---------------------------------------------------------
  {
    name: 'vbridge_status',
    title: 'Virtuoso Bridge status',
    description:
      'Compact managed-runtime state: setup, connection, runtime, daemon, selected instance, dialogs, attached agents and active actions. ' +
      'Call this first: the answer also carries "access", the profile and scope of this session and every tool it may not call with what would unlock it.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; narrows the answer to one connection.'),
      wait_ms: INTEGER('Wait budget while a start is in progress, in milliseconds.'),
      sections: { type: 'array', items: { type: 'string', enum: ['setup', 'connection', 'runtime', 'daemon', 'instance', 'dialogs', 'agents', 'actions'] } },
    }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_connections',
    title: 'List connections',
    description: 'Saved connection profiles with secrets removed.',
    inputSchema: OBJECT({ include_disabled: BOOLEAN('Include disabled profiles.') }),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_instances',
    title: 'Discover daemon instances',
    description: 'Discover automatic-session daemons and show the selected port and workdir.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name.'),
      timeout_sec: INTEGER('Discovery budget in seconds.'),
    }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_host_key',
    title: 'Probe host keys',
    description: 'Return SSH host-key fingerprints without connecting or trusting anything.',
    inputSchema: OBJECT({ connection: STRING('Connection id or name.') }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_ping',
    title: 'Ping the daemon',
    description: 'Round-trip the sidecar and report daemon health.',
    inputSchema: OBJECT({ connection: STRING('Connection id or name.'), runtime: STRING('Runtime id.') }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_test_connection',
    title: 'Test a connection',
    description: 'Probe SSH/authentication reachability without starting a runtime.',
    inputSchema: OBJECT({ connection: STRING('Connection id or name.') }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_setup_status',
    title: 'Setup status',
    description: 'Venv, source mode and installed version; optionally include preflight details.',
    inputSchema: OBJECT({ refresh: BOOLEAN('Re-probe the venv.'), preflight: BOOLEAN('Include preflight.') }),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_setup_diagnose',
    title: 'Diagnose setup',
    description: 'Readiness checks for Python, venv, import, backends and source.',
    inputSchema: OBJECT({}),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_script_status',
    title: 'Script job status',
    description: 'One script job snapshot, with captured CIW diagnostics when settled.',
    inputSchema: OBJECT({
      job_id: STRING('Script job id.'),
      wait_ms: INTEGER('Wait budget in milliseconds.'),
    }, ['job_id']),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_script_list',
    title: 'List script jobs',
    description: 'Recent script jobs.',
    inputSchema: OBJECT({
      limit: INTEGER('Maximum jobs.', { minimum: 1, maximum: 100 }),
      cursor: STRING('Pagination cursor.'),
    }),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'readonly',
  },
  {
    name: 'vbridge_api_describe',
    title: 'Describe the bridge API',
    description:
      'Describe the bridge API at three zoom levels: no target for a compact index of targets and method names, ' +
      'target for signatures and parameters, method for one docstring. The index is deliberately small; ask for a target before reading signatures.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      target: STRING('Dotted target, for example client.schematic.'),
      method: STRING('Method name.'),
      depth: INTEGER('Describe depth.', { minimum: 1, maximum: 4 }),
    }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'readonly',
  },

  // -- lifecycle and execution -------------------------------------------
  {
    name: 'vbridge_start',
    title: 'Start the runtime',
    description: 'Start or reuse the managed tunnel and daemon. Returns running, waiting (CIW load needed) or needs-trust.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name.'),
      sub_instance: STRING('Configured sub-instance id, name or workdir.'),
      work_dir: STRING('Automatic-session workdir filter.'),
      wait_ms: INTEGER('Wait budget in milliseconds.'),
    }),
    annotations: WRITE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_stop',
    title: 'Stop the runtime',
    description: 'Stop the shared runtime. Refuses while other agents have active actions unless force is true.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name.'),
      runtime: STRING('Runtime id.'),
      force: BOOLEAN('Stop even when another agent has an active action.'),
    }),
    annotations: DESTRUCTIVE_IDEMPOTENT,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_restart',
    title: 'Restart the runtime',
    description: 'Stop and start the managed runtime.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name.'),
      sub_instance: STRING('Configured sub-instance id, name or workdir.'),
      work_dir: STRING('Automatic-session workdir filter.'),
      wait_ms: INTEGER('Wait budget in milliseconds.'),
    }),
    annotations: DESTRUCTIVE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_select_instance',
    title: 'Select a daemon instance',
    description: 'Select a discovered automatic-session port, optionally with its workdir.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name.'),
      port: INTEGER('Daemon port.', { minimum: 1, maximum: 65535 }),
      work_dir: STRING('Remote workdir that identifies the instance.'),
    }, ['port']),
    annotations: WRITE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_deploy_daemon',
    title: 'Deploy the daemon setup',
    description: 'Prepare and upload the daemon bootstrap and return the CIW load line.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name.'),
      replace: BOOLEAN('Replace differing generated bootstrap files.'),
    }),
    annotations: WRITE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_evaluate',
    title: 'Evaluate SKILL',
    description: 'Run one SKILL expression in Virtuoso (maximum 64k characters).',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      expr: STRING('SKILL expression.', { minLength: 1, maxLength: 64000 }),
      timeout: INTEGER('Timeout in seconds.', { minimum: 5, maximum: 600 }),
    }, ['expr']),
    annotations: DESTRUCTIVE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_api_call',
    title: 'Call the bridge API',
    description: 'Call one public bridge Python API method. The generic escape hatch.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      target: STRING('Dotted target; defaults to client.'),
      method: STRING('Method name.'),
      args: { type: 'array', description: 'Positional arguments.' },
      kwargs: { type: 'object', description: 'Keyword arguments.' },
      timeout_sec: INTEGER('Timeout in seconds.', { minimum: 1, maximum: 86400 }),
      description: STRING('One-line label for the activity list.'),
    }, ['method']),
    annotations: DESTRUCTIVE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_script_run',
    title: 'Run a Python script',
    description: 'Run batched Python in the plugin venv. Returns a job id when the job is still running.',
    inputSchema: OBJECT({
      description: STRING('One-line human label.', { minLength: 1, maxLength: 160 }),
      code: STRING('Inline Python source.'),
      path: STRING('Path to a Python file.'),
      connect: BOOLEAN('Connect the bridge client before the body.'),
      timeout_sec: INTEGER('Hard timeout in seconds.', { minimum: 1, maximum: 86400 }),
      wait_ms: INTEGER('How long to wait for completion.', { minimum: 0, maximum: 300000 }),
      runtime: STRING('Runtime id.'),
      connection: STRING('Connection id or name.'),
    }, ['description']),
    annotations: DESTRUCTIVE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_script_cancel',
    title: 'Cancel a script job',
    description: 'Cancel one running script job.',
    inputSchema: OBJECT({ job_id: STRING('Script job id.') }, ['job_id']),
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
    minScope: 'standard',
    profile: 'core',
  },

  // -- configuration ------------------------------------------------------
  {
    name: 'vbridge_trust_host',
    title: 'Trust a host key',
    description: 'Trust one fingerprint the human confirmed. Never auto-trusts.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name.'),
      fingerprint: STRING('SHA256 fingerprint confirmed by the user.'),
      sub_instance: STRING('Configured sub-instance id, name or workdir.'),
    }, ['fingerprint']),
    annotations: WRITE,
    minScope: 'admin',
    profile: 'core',
  },
  {
    name: 'vbridge_save_connection',
    title: 'Save a connection',
    description: 'Create or retarget a connection profile. Secrets are write-only.',
    inputSchema: OBJECT({
      config: { type: 'object', description: 'Connection fields.', additionalProperties: true },
      secret: { type: 'object', description: 'Write-only credentials.', additionalProperties: true },
    }, ['config']),
    annotations: WRITE,
    minScope: 'admin',
    profile: 'core',
  },
  {
    name: 'vbridge_delete_connection',
    title: 'Delete a connection',
    description: 'Delete a saved connection profile.',
    inputSchema: OBJECT({ connection: STRING('Connection id or name.') }, ['connection']),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
    minScope: 'admin',
    profile: 'core',
  },
  {
    name: 'vbridge_setup_install',
    title: 'Install or update the bridge',
    description: 'Create, repair or update the isolated venv. Long installs return pending.',
    inputSchema: OBJECT({
      recreate: BOOLEAN('Delete and recreate the venv.'),
      confirm: BOOLEAN('Approve installing without OpenSSH.'),
      wait_ms: INTEGER('Initial wait in milliseconds.'),
    }),
    annotations: WRITE,
    minScope: 'admin',
    profile: 'core',
  },
  {
    name: 'vbridge_setup_configure',
    title: 'Configure the plugin',
    description: 'Persist runtime defaults and the source selection.',
    inputSchema: OBJECT({
      settings: { type: 'object', description: 'Runtime defaults.', additionalProperties: true },
      source: { type: 'object', description: 'Source selection.', additionalProperties: true },
    }),
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    minScope: 'admin',
    profile: 'core',
  },
  {
    name: 'vbridge_clear_cache',
    title: 'Clear a cache',
    description: 'Clear one cache: pip, sources, jobs, results or logs.',
    inputSchema: OBJECT({ cache: { type: 'string', enum: ['pip', 'sources', 'jobs', 'results', 'logs'] } }, ['cache']),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    minScope: 'admin',
    profile: 'core',
  },

  // -- extended domain verbs ---------------------------------------------
  // Every verb marked `parity` exists only so this server answers the tool names
  // the stock upstream MCP server exposes; the plugin's own tools cover the same
  // work. The configuration panel can hide them.
  {
    name: 'vbridge_list_libraries',
    title: 'List libraries',
    description: 'Libraries visible in the running Virtuoso session, each with its path and technology library.',
    inputSchema: OBJECT({ ...RUNTIME_REF }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_list_cells',
    title: 'List cells',
    description: 'Cells and views of one library in the running session. Names only: vbridge_api_call returns the full cell objects.',
    inputSchema: OBJECT({ ...RUNTIME_REF, lib: STRING('Library name.') }, ['lib']),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_check_schematic',
    title: 'Check and save a schematic',
    description: 'Run schCheck plus dbSave on one cellview and return scoped diagnostics.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      lib: STRING('Library name.'),
      cell: STRING('Cell name.'),
      view: STRING('View name; defaults to schematic.'),
    }, ['lib', 'cell']),
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
    minScope: 'standard',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_screenshot',
    title: 'Capture a window',
    description: 'Capture a Virtuoso window to PNG; returns the image block and saved path.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      target: STRING('Window target: ciw, current, a view name or a window number.'),
      path: STRING('Local output path.'),
    }),
    annotations: WRITE,
    minScope: 'standard',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_simulate',
    title: 'Run a Spectre netlist',
    description: 'Run one .scs netlist through the bridge Spectre simulator.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      netlist: STRING('Netlist path.'),
      mode: { type: 'string', enum: ['spectre', 'aps', 'ax', 'mx', 'cx', 'lx'] },
      timeout_sec: INTEGER('Timeout in seconds.', { minimum: 60, maximum: 7200 }),
    }, ['netlist']),
    annotations: WRITE,
    minScope: 'standard',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_read_waveform',
    title: 'Read a waveform',
    description: 'Read PSF ASCII signals and return per-signal statistics. The raw samples are not returned: vbridge_api_call or vbridge_script_run reads them.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      path: STRING('PSF file or directory.'),
      signals: { type: 'array', items: { type: 'string' } },
      at: { type: 'array', items: { type: 'number' } },
    }, ['path']),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_search_docs',
    title: 'Search Cadence documentation',
    description: 'Search installed Cadence documentation through the bridge API. Returns matching hits only.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      query: STRING('Search query.', { minLength: 2, maxLength: 300 }),
      limit: INTEGER('Maximum results.', { minimum: 1, maximum: 50 }),
    }, ['query']),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_lookup_skill',
    title: 'Find SKILL functions',
    description: 'Find SKILL functions by name fragment. Returns documentation only; running one needs vbridge_evaluate.',
    inputSchema: OBJECT({ ...RUNTIME_REF, query: STRING('Name fragment.', { minLength: 2, maxLength: 200 }) }, ['query']),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_describe_skill',
    title: 'Describe a SKILL function',
    description: 'Show documentation for one SKILL function. Returns documentation only; running one needs vbridge_evaluate.',
    inputSchema: OBJECT({ ...RUNTIME_REF, func: STRING('Function name.', { minLength: 1, maxLength: 200 }) }, ['func']),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_load_file',
    title: 'Load an IL file',
    description: 'Load one local .il file into Virtuoso.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      path: STRING('IL file path.'),
      timeout_sec: INTEGER('Timeout in seconds.', { minimum: 5, maximum: 600 }),
    }, ['path']),
    annotations: DESTRUCTIVE,
    minScope: 'standard',
    profile: 'extended',
    parity: true,
  },
  {
    name: 'vbridge_ciw',
    title: 'Read CIW output',
    description: 'Recent CIW transcript lines for diagnostics.',
    inputSchema: OBJECT({
      ...RUNTIME_REF,
      lines: INTEGER('Number of lines.', { minimum: 1, maximum: 2000 }),
    }),
    annotations: RO_OW,
    minScope: 'readOnly',
    profile: 'extended',
  },

  // -- watch tasks --------------------------------------------------------
  // A task lives in the plugin ledger, never in a session: an MCP client only
  // submits, inspects, claims and acks.
  {
    name: 'vbridge_task_submit',
    title: 'Submit a watch task',
    description:
      'Submit a long-horizon watch instead of polling in a loop or writing a watcher script. ' +
      'kind "wait_for_resource" samples one server metric until the predicate holds for N consecutive samples; ' +
      'kind "wait_for_simulation" test-runs a Python checker or extractor="spectre" with remote runs and then runs it on an interval until the simulation is finished or failed. ' +
      'A rejected checker stores nothing and returns its output tail. ' +
      'The task outlives this session: claim its brief with vbridge_task_briefs or hold vbridge_task_wait.',
    inputSchema: OBJECT({
      kind: { type: 'string', enum: ['wait_for_resource', 'wait_for_simulation'], description: 'What to watch.' },
      connection: STRING('Connection id or name; omit to use the default connection.'),
      sub_instance: STRING('Configured sub-instance id, name or workdir.'),
      label: STRING('Short one-line name for the watched work; it appears in the queue and in the brief.'),
      poll_interval_ms: INTEGER('Sample interval in milliseconds.', { minimum: 10000, maximum: 3600000 }),
      predicate: {
        type: 'object',
        description:
          'For wait_for_resource: {metric, path, op, value}. metric is one of load1, load5, memFreeBytes, diskFreeBytes, diskFreeRatio, quotaState; op is one of >=, >, <=, <, ==. ' +
          'diskFreeBytes and diskFreeRatio need an absolute path; quotaState is text and only supports ==.',
        additionalProperties: true,
      },
      required_consecutive: INTEGER('For wait_for_resource: consecutive samples that must satisfy the predicate.', { minimum: 1, maximum: 10 }),
      ...spectreFields(true),
      wake: {
        ...OBJECT({
          adapter: STRING('Opt-in wake adapter.', { enum: ['codex'] }),
          thread_id: STRING('Exact submitting Codex thread UUID authorized for this MCP key.'),
          threadId: STRING('Camel-case alias of thread_id. Supply only one.'),
          resume: BOOLEAN('Request daemon resume when queueing. Queueing does not acknowledge a brief.'),
        }, ['adapter']),
        description: 'Optional admin-authorized Codex wake. Requires thread_id; never infer a destination.',
        oneOf: [{ required: ['thread_id'] }, { required: ['threadId'] }],
      },
      code: STRING('For wait_for_simulation: inline Python checker; mutually exclusive with path.'),
      path: STRING('For wait_for_simulation: absolute path to a Python checker file; mutually exclusive with code.'),
      criteria: { type: 'array', items: { type: 'string', enum: ['finished', 'failed'] }, description: 'For wait_for_simulation: finishing criteria to wake on; defaults to both.' },
      timeout_sec: INTEGER('For wait_for_simulation: per-sample checker timeout in seconds.', { minimum: 5, maximum: 3600 }),
      connect: BOOLEAN('For wait_for_simulation: the checker needs the bridge client, which requires a running runtime. Default false.'),
    }, ['kind']),
    annotations: WRITE,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_task_list',
    title: 'List watch tasks',
    description: 'List the watch tasks of one connection: kind, state, next sample, consecutive progress, last error and brief state.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; omit to use the default connection.'),
      state: { type: 'string', enum: ['watching', 'satisfied', 'delivered', 'undelivered', 'error', 'stale', 'cancelled'], description: 'Optional state filter.' },
      limit: INTEGER('Maximum number of tasks.', { minimum: 1, maximum: 50 }),
    }),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'core',
  },
  {
    name: 'vbridge_task_status',
    title: 'Read one watch task',
    description: 'Read one watch task with its recent samples and its briefs. The samples explain why a watch has not fired yet.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; omit to use the default connection.'),
      task: STRING('Task id (task_...).'),
    }, ['task']),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'core',
  },
  {
    name: 'vbridge_task_cancel',
    title: 'Cancel a watch task',
    description: 'Cancel one watch task. The watch stops sampling and will never produce a brief; its pending briefs are marked undelivered.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; omit to use the default connection.'),
      task: STRING('Task id (task_...).'),
    }, ['task']),
    annotations: WRITE_IDEMPOTENT,
    minScope: 'standard',
    profile: 'core',
  },
  {
    name: 'vbridge_task_briefs',
    title: 'Claim pending briefs',
    description:
      'Claim the briefs waiting on one connection. Claiming leases a brief so a second claimer cannot take it; the lease expires if the brief is never acked. ' +
      'Read the body, act on it, then call vbridge_task_ack.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; omit to use the default connection.'),
      task: STRING('Optional task id to claim only that task\'s brief.'),
      lease_ms: INTEGER('Lease duration in milliseconds.', { minimum: 1000, maximum: 3600000 }),
    }),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'core',
  },
  {
    name: 'vbridge_task_wait',
    title: 'Wait for a brief',
    description:
      'Long-poll for a brief on one connection: it returns as soon as a brief exists (claimed, with its lease) or when wait_ms elapses. ' +
      'A timeout means no brief has arrived yet, not that the watch failed; the task keeps sampling, so call again or use vbridge_task_briefs.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; omit to use the default connection.'),
      task: STRING('Optional task id to wait for one task only.'),
      wait_ms: INTEGER('How long to hold the call, in milliseconds (default 60000).', { minimum: 0, maximum: 300000 }),
      lease_ms: INTEGER('Lease duration for a claimed brief, in milliseconds.', { minimum: 1000, maximum: 3600000 }),
    }),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'core',
  },
  {
    name: 'vbridge_task_ack',
    title: 'Acknowledge a brief',
    description:
      'Acknowledge a claimed brief with the lease id the claim returned; acking is the only way a task becomes delivered and it is idempotent. ' +
      'A brief never authorizes cancelling anything on the server: do what it asks, then ack it.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; omit to use the default connection.'),
      brief: STRING('Brief id (brief_...) from the claim.'),
      lease: STRING('Lease id (lease_...) the claim returned.'),
    }, ['brief', 'lease']),
    annotations: RO,
    minScope: 'readOnly',
    profile: 'core',
  },
  {
    name: 'vbridge_task_sweep',
    title: 'Run the stale check',
    description:
      'Run the stale check now: tasks whose connection is gone or disabled, whose checker file disappeared or that are far overdue stop sampling and are listed with their reason, ' +
      'and old terminal tasks past retention are removed. A pending brief is never removed.',
    inputSchema: OBJECT({
      connection: STRING('Connection id or name; omit to sweep every connection that has a ledger.'),
    }),
    annotations: WRITE_IDEMPOTENT,
    minScope: 'admin',
    profile: 'core',
  },
  {
    name: 'vbridge_task_notify',
    title: 'Out-of-band notifier',
    description:
      'Admin only. Show, configure or run the out-of-band notifier that receives a watch brief when no session can be woken. ' +
      'action "show" reports the stored notifier; "configure" stores argv (an array whose first element is the absolute path of the executable; it is never a shell command), ' +
      'mode "stdin" (the brief is written to the process stdin) or "file" (the brief is written to that absolute path and only the path is appended to argv), and enabled=false removes it; ' +
      'action "run" delivers the briefs still pending on one connection. The brief body never appears on the command line.',
    inputSchema: OBJECT({
      action: { type: 'string', enum: ['show', 'configure', 'run'], description: 'Notifier operation.' },
      connection: STRING('Connection id or name for action "run"; omit to use the default connection.'),
      argv: { type: 'array', items: { type: 'string' }, description: 'For configure: the executable as argv[0] (absolute path) followed by its arguments, already split; never a shell string.' },
      mode: { type: 'string', enum: ['stdin', 'file'], description: 'For configure: how the brief reaches the program. Default stdin.' },
      file: STRING('For configure with mode "file": the absolute path the brief is written to; it is appended to argv.'),
      timeout_sec: INTEGER('For configure: how long one notifier run may take, in seconds.', { minimum: 1, maximum: 120 }),
      enabled: BOOLEAN('For configure: false removes the stored notifier.'),
    }, ['action']),
    annotations: WRITE,
    minScope: 'admin',
    profile: 'core',
  },
]

export const TOOL_NAMES = TOOLS.map((tool) => tool.name)

export const SCOPE_RANK = { readOnly: 0, standard: 1, admin: 2 }
export const PROFILE_RANK = { readonly: 0, core: 1, extended: 2 }

export function normalizeScope(value) {
  return SCOPE_RANK[value] !== undefined ? value : 'readOnly'
}

export function normalizeProfile(value) {
  return PROFILE_RANK[value] !== undefined ? value : 'core'
}

export function publicTool(tool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations,
  }
}

export function listTools(profile, scope, { parityTools = true } = {}) {
  const profileRank = PROFILE_RANK[normalizeProfile(profile)]
  const scopeRank = SCOPE_RANK[normalizeScope(scope)]
  return TOOLS.filter(
    (tool) =>
      PROFILE_RANK[tool.profile] <= profileRank &&
      SCOPE_RANK[tool.minScope] <= scopeRank &&
      (parityTools || tool.parity !== true),
  )
}

export function findTool(name) {
  return TOOLS.find((tool) => tool.name === name)
}

export function profileSummary() {
  return PROFILES.map((profile) => ({
    profile,
    tools: TOOLS.filter((tool) => PROFILE_RANK[tool.profile] <= PROFILE_RANK[profile]).length,
  }))
}
