/**
 * Browser half of the Virtuoso Bridge plugin.
 *
 * Registers a right-sidebar tab type ("Virtuoso Bridge"), a Settings page for
 * setup/connection/credential configuration, and a compact composer opener.
 * All state and operations go through the same Host HTTP endpoint the agent
 * tools use; the panel is a projection of the Host runtime manager.
 */
window.__ModuleLoader__.load({
  id: '@nekomona/dsh-virtuoso-bridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'virtuosoBridge'
    const PANEL_ID = 'virtuoso-bridge'
    const KIND = 'virtuoso-bridge'
    const TYPE_ID = '@nekomona/dsh-virtuoso-bridge/dashboard'
    const BASE_PATH = '/__dsh/virtuoso-bridge'
    const PROJECT_URL = 'https://github.com/Arcadia-1/virtuoso-bridge-lite'

    const en = {
      'tab.title': 'Virtuoso Bridge',
      'tab.description': 'Connections, attached agents, caches and ongoing actions for virtuoso-bridge-lite.',
      'runtime.title': 'Virtuoso Bridge',
      'runtime.description': 'Live connection, daemon, agent and operation status.',
      'runtime.open': 'Toggle the Virtuoso Bridge runtime panel',
      'api.title': 'Bridge call',
      'api.skill': 'SKILL code',
      'api.arguments': 'Arguments',
      'script.title': 'Script',
      'script.code': 'Code',
      'script.result': 'Result',
      'script.running': 'Running...',
      'script.failed': 'Failed',
      'script.stopped': 'Stopped',
      'script.noResult': 'No result',
      'script.inspect': 'Inspect call',
      'config.title': 'Virtuoso Bridge settings',
      'config.sidebarTitle': 'Virtuoso Bridge settings',
      'config.intro': 'Connect to a Virtuoso session and manage its bridge.',
      'config.open': 'Open settings',
      'config.github': 'GitHub project',
      'config.basedOn': 'This plugin is based on ',
      'open': 'Open Virtuoso Bridge dashboard',
      'settings.title': 'Virtuoso Bridge',
      'loading': 'Loading Virtuoso Bridge state…',
      'live': 'Live',
      'polling': 'Polling',
      'refresh': 'Refresh',
      'more': 'More actions',
      'attention.title': 'Needs attention',
      'retry': 'Retry',
      'none': 'None',
      'cancel': 'Cancel',
      'save': 'Save',
      'saving': 'Saving…',
      'delete': 'Delete',
      'edit': 'Edit',
      'test': 'Test',
      'test.ready': 'Target ready',
      'test.sshOnly': 'SSH reachable, target not ready',
      'test.failed': 'Connection test failed',
      'test.ssh': 'SSH',
      'test.python': 'Remote Python',
      'test.scratch': 'Scratch root',
      'test.daemon': 'Daemon',
      'test.hint': 'Hint',
      'test.hostKey': 'Host key confirmation required',
      'deploy.guidance': 'Fixed legacy deployment (not discoverable):',
      'add': 'Add',
      'start': 'Start',
      'stop': 'Stop',
      'restart': 'Restart',
      'install': 'Install',
      'repair': 'Repair',
      'update': 'Update',
      'diagnose': 'Diagnose',
      'clear': 'Clear',
      'section.connections': 'Server connections',
      'section.agents': 'Agent activity',
      'section.watched': 'Watched tasks',
      'runtime.show': 'Open Virtuoso Bridge',
      'section.caches': 'Local cache storage',
      'section.storage': 'Storage',
      'section.actions': 'Ongoing actions',
      'section.logs': 'Recent activity',
      'section.globalHistory': 'Activity',
      'mcp.title': 'MCP server',
      'mcp.enabled': 'Enabled',
      'mcp.disabled': 'Disabled',
      'mcp.enable': 'Enable',
      'mcp.disable': 'Disable',
      'mcp.profile.readonly': 'Read-only',
      'mcp.profile.core': 'Core',
      'mcp.profile.extended': 'Extended',
      'mcp.scope.readOnly': 'Read-only',
      'mcp.scope.standard': 'Standard',
      'mcp.scope.admin': 'Admin',
      'mcp.endpoint': 'Endpoint',
      'mcp.port': 'Fixed loopback port (1024–65535). Press Enter to apply and reconnect clients.',
      'mcp.tokens': 'Issued tokens',
      'mcp.tokensHint': 'One line per token, with its own name, toolset and access; Show reveals its secret, and the sessions it opened fold out underneath.',
      'mcp.noTokens': 'No token issued yet.',
      'mcp.tokenCreate': 'Issue token',
      'mcp.tokenName': 'Name',
      'mcp.tokenToolset': 'Toolset',
      'mcp.tokenAccess': 'Access',
      'mcp.tokenColumn': 'Token',
      'mcp.tokenLastUsed': 'Last used',
      'mcp.tokenSet': 'Token configured',
      'mcp.noToken': 'No token configured',
      'mcp.created': 'Created',
      'mcp.edit': 'Edit',
      'mcp.invalidate': 'Invalidate',
      'mcp.show': 'Show',
      'mcp.hide': 'Hide',
      'mcp.newSecret': 'New secret',
      'mcp.secretMissing': 'This token was issued before its secret was stored, so it cannot be shown. Issue a new secret for it.',
      'mcp.secretHidden': 'Show the token first to copy it.',
      'mcp.jsonHidden': 'Show the token first: a configuration without its key is of little use.',
      'mcp.copy': 'Copy',
      'mcp.copyJson': 'Copy JSON',
      'mcp.copied': 'Copied',
      'mcp.activities': 'Activities',
      'mcp.client': 'Client',
      'mcp.calls': 'Calls',
      'mcp.lastSeen': 'Last seen',
      'mcp.close': 'Close',
      'mcp.disabledHint': 'Enable the server to accept local MCP clients.',
      'settings.hybrid': 'Use hybrid DSH tools',
      'settings.blockGoal': 'Pause automatic goal checks while monitoring tasks',
      'settings.blockGoalHint': 'Resume automatic checks for the same unchanged goal when the session’s last watch ends or you turn this option off.',
      'settings.hybridHint': 'Combines watch actions. Save and restart DSH to apply. Leave off for the full named catalog.',
      'mcp.hybrid': 'Use hybrid MCP tools',
      'mcp.hybridHint': 'New sessions discover less common operations on demand. Leave off for clients requiring named tools or strict argument schemas.',
      'mcp.parityTools': 'Also offer the stock MCP tool names',
      'mcp.parityToolsHint': 'These verbs only mirror the upstream MCP server so its tool list matches. Switch them off to leave the DSH tools alone.',
      'mcp.delivery': 'Delivery',
      'mcp.delivery.handles': 'task handles',
      'mcp.delivery.wait': 'long-poll',
      'mcp.delivery.pull': 'pull',
      'watcher.title': 'Task watcher',
      'watcher.enable': 'Watch long-horizon conditions and wake the agent',
      'watcher.hint': 'Switching it off closes the ledger and hides every watch tool until it is switched on again.',
      'watcher.unavailable': 'The ledger could not be opened; see the plugin log.',
      'history.script': 'Script',
      'history.runtime': 'Runtime',
      'history.connection': 'Connection',
      'history.setup': 'Setup',
      'history.shell': 'Shell',
      'history.tool': 'Tool',
      'history.operation': 'Operation',
      'history.noHistory': 'No completed history yet.',
      'history.running': 'Running',
      'history.operations': 'Operations',
      'history.code': 'Code',
      'history.input': 'Input',
      'history.result': 'Result',
      'history.details': 'Details',
      'history.loading': 'Loading…',
      'history.noResult': 'No result yet.',
      'history.noContent': 'No content.',
      'section.setup': 'Environment',
      'section.defaults': 'Defaults',
      'section.credentials': 'Credentials',
      'setup.installed': 'Isolated environment ready',
      'setup.openHint': 'Open settings to install or repair the environment.',
      'setup.notInstalled': 'The isolated virtuoso-bridge environment is not installed yet.',
      'setup.installing': 'Installing…',
      'setup.pythonRequirement': 'Python 3.9+ is required before creating the environment. Install a supported Python or set the Python executable in the environment settings.',
      'setup.source': 'Source',
      'setup.venv': 'Virtualenv',
      'setup.python': 'Python',
      'setup.version': 'Package',
      'setup.log': 'Installation log',
      'setup.sourceAndLog': 'Source and install log',
      'setup.emptyLog': 'No installation has run yet.',
      'setup.error': 'Environment problem',
      'setup.mode.bundled': 'Bundled source (pinned submodule)',
      'setup.mode.local': 'Local development repo',
      'setup.mode.git': 'Git repository',
      'setup.modeHint': 'Bundled mode installs the pinned virtuoso-bridge-lite/ submodule source and needs that submodule checked out; Git and local modes follow your checkout.',
      'setup.localPath': 'Local repository path',
      'setup.repoUrl': 'Git repository URL',
      'setup.gitRef': 'Git ref',
      'setup.pythonPath': 'Python executable',
      'setup.agentDocs': 'Agent documentation',
      'setup.recreate': 'Recreate the virtualenv before installing',
      'conn.empty': 'No server connection yet. Add one below or in Settings → Virtuoso Bridge.',
      'conn.add': 'Add connection',
      'conn.new': 'New connection',
      'conn.name': 'Name',
      'conn.host': 'Server host',
      'conn.user': 'SSH user',
      'conn.port': 'Daemon port',
      'conn.portHint': 'Leave blank to derive it from the SSH user (the bridge uses SHA-1 of the user, 65000–65499).',
      'conn.portAuto': 'Derive port from SSH user',
      'conn.autoSessions': 'Automatic sessions (OS-assigned daemon ports)',
      'conn.autoSessionsHint': 'Opt in to instance discovery. Leave the fixed daemon port unused and optionally filter by a remote working directory or select one instance port.',
      'conn.instancePort': 'Instance port selector',
      'conn.instancePortHint': 'Optional. Select exactly one discovered instance; leave blank to use the only match.',
      'conn.remoteWorkDir': 'Remote work directory filter',
      'conn.remoteWorkDirHint': 'VB_REMOTE_WORK_DIR: an absolute remote path used to narrow automatic session discovery.',
      'conn.daemonSetup': 'Shared daemon setup',
      'conn.daemonSetupHint': 'VB_DAEMON_SETUP: optional shared virtuoso_setup.il installed by install-daemon.',
      'conn.remoteScratchRoot': 'Remote scratch root',
      'conn.remoteScratchRootHint': 'VB_REMOTE_SCRATCH_ROOT: shared parent for deployment, records and discovery; an absolute path is preferred, and a leading ~/ is resolved on the remote account before any upload (Virtuoso load() does not expand ~).',
      'conn.sshProxy': 'SSH proxy',
      'conn.sshProxyHint': 'Paramiko only: socks5://host:port for the first SSH hop.',
      'conn.sshMaxSessions': 'Max SSH sessions',
      'conn.brokerHint': 'Paramiko shares one authenticated command transport per destination across scripts and watchers. The daemon tunnel stays separate.',
      'conn.broker': 'SSH command broker',
      'conn.brokerCounts': 'Connections / calls / failed connects',
      'conn.openSshWarning': 'OpenSSH may trigger repeated SSH logins',
      'conn.switchBackend': 'To reuse SSH connections for commands and watchers, edit each listed connection, set SSH backend to paramiko, save, and restart any running instances.',
      'conn.daemonHost': 'Daemon host',
      'conn.deployHost': 'Deployment host',
      'conn.guiHost': 'GUI host',
      'conn.clientId': 'Client identity',
      'conn.autoBadge': 'auto sessions',
      'conn.subInstances': 'Workdir sub-instances',
      'conn.subInstancesHint': 'Each workdir is a separate Virtuoso CIW sub-instance using an OS-assigned daemon port. Select it by workdir; no port is required.',
      'conn.addSub': 'Add workdir',
      'conn.subName': 'Sub-instance name',
      'conn.subWorkDir': 'Remote workdir',
      'conn.removeSub': 'Remove workdir',
      'conn.noSubInstances': 'No workdir sub-instances.',
      'instances.title': 'Discovered Virtuoso instances',
      'instances.discover': 'Discover instances',
      'instances.empty': 'No instances discovered.',
      'instances.port': 'Port',
      'instances.pid': 'Virtuoso PID',
      'instances.workDir': 'Working directory',
      'instances.instance': 'Instance',
      'instances.use': 'Use this instance',
      'instances.selected': 'Selected',
      'instances.selectHint': 'Selecting an instance stores its port as the connection instance selector; start the runtime afterwards.',
      'instances.failed': 'Instance discovery failed',
      'instances.choose': 'Choose instance',
      'instances.loading': 'Discovering instances over SSH…',
      'instances.refresh': 'Refresh instances',
      'instances.scanAll': 'Scan all workdirs',
      'instances.scanning': 'Scanning…',
      'instances.scopeHint': 'Showing instances under the configured workdir. Scan all workdirs to see the rest of the server.',
      'instances.match': 'matches workdir',
      'instances.ownedBy': 'configured as',
      'instances.addConnection': 'Add as connection',
      'instances.draftHint': 'Read-only SSH discovery for the server fields above. Pick an instance to fill its workdir and port.',
      'instances.detectedTitle': 'Detected sessions not added yet',
      'instances.detectedHint': 'These CIWs are running on this server without a connection in the plugin.',
      'instances.allConfigured': 'Every detected instance already has a connection.',
      'instances.startHint': 'Several instances were found. Pick the one this connection should use.',
      'instances.hostStale': 'The Virtuoso Bridge host is still running the previous build. Restart DSH to load the updated host half, then discover again.',
      'instances.badRemotePython': 'The remote python used for discovery is a shell wrapper that cannot run Python code. Put a real Python 3 path (for example /usr/bin/python3) first on the server PATH, then discover again.',
      'instances.setupHint': 'Load this in the intended CIW:',
      'instances.selectedScope': 'Selected instance',
      'conn.serverConnections': 'connections',
      'conn.detectSessions': 'Detect sessions',
      'conn.newOnServer': 'New connection on this server',
      'conn.addedFromDiscovery': 'Created from a discovered instance',
      'deploy.title': 'Daemon deployment',
      'deploy.deploy': 'Deploy daemon setup',
      'deploy.replace': 'Replace setup',
      'deploy.shared': 'Using shared daemon setup (install-daemon); a client cannot replace it.',
      'deploy.ready': 'Daemon setup prepared.',
      'deploy.loadHint': 'Load this in the intended idle CIW, then restart the runtime:',
      'deploy.copy': 'Copy load line',
      'deploy.dismiss': 'Dismiss',
      'deploy.confirmReplace': 'Replace differing generated daemon files? The old bundle is retained by the bridge.',
      'deploy.conflictTitle': 'Existing daemon setup differs',
      'deploy.conflictHint': 'Overwrite the remote generated setup? The old bundle is retained as a backup.',
      'deploy.overwrite': 'Overwrite',
      'deploy.localDaemon': 'New daemon',
      'deploy.remoteDaemon': 'Existing daemon',
      'deploy.versionUnknown': 'version unknown',
      'conn.sshPort': 'SSH port',
      'conn.localPort': 'Local tunnel port',
      'conn.jumpHost': 'Jump host',
      'conn.jumpUser': 'Jump host user',
      'conn.backend': 'SSH backend',
      'conn.identityFile': 'SSH identity file',
      'conn.spectreHost': 'Spectre host',
      'conn.envShell': 'Remote shell',
      'conn.envShell.auto': 'Auto-detect',
      'conn.envShell.csh': 'csh',
      'conn.envShell.sh': 'sh',
      'conn.envShellHint': 'Auto sources the Cadence environment script under csh and sh and picks the one where virtuoso is available.',
      'conn.cadenceEnvScript': 'Cadence environment script',
      'conn.cadenceEnvScriptHint': 'VB_CADENCE_CSHRC: the site script that sets up the Cadence environment (csh or sh).',
      'conn.detectShell': 'Detect shell',
      'conn.detectedShell': 'Detected shell',
      'conn.notes': 'Notes',
      'conn.token': 'Daemon token',
      'conn.tokenStored': 'A daemon token is stored for this connection.',
      'conn.tokenHint': 'Leave blank to keep the stored value. Tokens are kept by DSH credentials and never shown again.',
      'conn.clearToken': 'Clear the stored token',
      'conn.identityHint': 'Optional. Used to write a per-connection SSH config; system ssh remains the default.',
      'conn.kind.local': 'Local Virtuoso',
      'conn.kind.remote': 'Remote server',
      'conn.ciwHint': 'Run this in the Virtuoso CIW, then refresh:',
      'conn.dialogHint': 'A CIW popup is blocking the bridge:',
      'conn.dialogClickHint': 'Click or answer it in the Virtuoso window, then refresh. Do not reinstall the daemon for this.',
      'conn.daemonLostHint': 'The daemon stopped answering after it was previously connected. Check the CIW for a modal dialog, a busy command, or a crashed session.',
      'conn.dialogUnknownHint': 'The daemon is not answering and dialog inspection could not complete.',
      'conn.default': 'Default',
      'conn.advancedNetwork': 'Advanced network',
      'conn.advancedRoles': 'Roles and environment',
      'conn.autoStart': 'Connect when DSH starts',
      'conn.deleteConfirm': 'Delete this connection? Its stored token is removed too.',
      'conn.hostKey': 'SSH host key',
      'conn.hostKeyUnknown': 'This server has not been trusted yet. Confirm the fingerprint before connecting.',
      'conn.hostKeyChanged': 'The server offered a different key than known_hosts. Verify it with the server administrator before replacing the old entry.',
      'conn.trust': 'Trust and start',
      'conn.trustHint': 'Only trust a fingerprint you verified out of band. This appends the key to your ~/.ssh/known_hosts.',
      'conn.fingerprint': 'Fingerprint',
      'conn.details': 'Details',
      'conn.tunnel': 'SSH tunnel',
      'conn.tunnelUp': 'up',
      'conn.tunnelDown': 'down',
      'conn.tunnelLostHint': 'The plugin-owned SSH tunnel exited, so the bridge has no live forward. Restart the runtime to reopen it.',
      'conn.failureDetails': 'Failure details',
      'conn.sshPortShort': 'SSH',
      'backends.title': 'SSH backends',
      'backends.openssh': 'OpenSSH',
      'backends.paramiko': 'Paramiko',
      'backends.missing': 'not found',
      'backends.installed': 'installed',
      'backends.installAnyway': 'Install with Paramiko only',
      'backends.confirmMissing': 'OpenSSH (ssh) is not on PATH. Continue installing the Paramiko backend? The OpenSSH backend will remain unavailable until ssh is installed.',
      'backends.extraHint': 'Paramiko and PySocks are installed by default from the bridge’s ssh extra.',
      'backends.installExtra': 'Install the Paramiko SSH extra by default',
      'setup.cacheDir': 'Local cache directory',
      'setup.cacheDirHint': 'Holds pip wheels, git checkouts, script jobs and large results. The venv, settings and logs stay in the data directory. Existing files are not moved.',
      'setup.cacheDirDefault': 'Use the data directory',
      'setup.browse': 'Browse…',
      'setup.backendsTitle': 'SSH backends',
      'setup.preflight': 'Refresh backends',
      'agents.empty': 'No agent has used a runtime yet.',
      'agents.inactive': 'inactive',
      'agents.active': 'active',
      'agents.current': 'current',
      'agents.openHint': 'Double-click to open this session',
      'agents.calls': 'calls',
      'agents.last': 'last used',
      'agents.live': 'live',
      'agents.offline': 'closed',
      'caches.empty': 'No cache directories yet.',
      'caches.files': 'files',
      'caches.free': 'free disk',
      'caches.truncated': 'partially measured',
      'actions.empty': 'No actions yet.',
      'actions.clear': 'Clear history',
      'actions.running': 'running',
      'logs.clear': 'Clear log',
      'logs.empty': 'No activity yet.',
      'state.starting': 'starting',
      'state.connecting': 'connecting',
      'state.waiting': 'waiting for CIW',
      'state.needs-trust': 'host key confirmation',
      'daemon.title': 'Daemon',
      'daemon.ready': 'responsive',
      'daemon.noResponse': 'no response',
      'daemon.authFailed': 'auth failed',
      'daemon.unreachable': 'unreachable',
      'daemon.unknown': 'not checked',
      'state.running': 'running',
      'state.stopping': 'stopping',
      'state.stopped': 'stopped',
      'state.error': 'error',
      'state.succeeded': 'succeeded',
      'state.failed': 'failed',
      'state.cancelled': 'cancelled',
      'state.timeout': 'timeout',
      'state.interrupted': 'interrupted',
      'action.install': 'Installation',
      'action.diagnose': 'Diagnosis',
      'error.title': 'Action failed',
      'error.setup': 'Could not load the dashboard state.',
      'error.timeout': 'The dashboard did not answer in time. The server operation may still be running — refresh to check its result.',
      'settings.intro': 'Configure the managed virtuoso-bridge-lite environment, server connections and durable credentials. The same operations are available to the agent through the virtuoso_bridge_* tools.',
      'settings.sourceSave': 'Save source',
      'settings.settingsSave': 'Save defaults',
      'settings.connectionSave': 'Save connection',
      'settings.installedAt': 'Installed',
      'settings.autoInstall': 'Install automatically before the first start',
      'settings.logToCiw': 'Log bridge calls to the Virtuoso CIW',
      'settings.ciwReport': 'Report CIW warnings/errors with results',
      'settings.maxScripts': 'Concurrent scripts',
      'settings.defaultConnection': 'Default connection',
      'settings.autoStartHint': 'Checked connections start when DSH launches.',
      'settings.defaultRemoteScratchRoot': 'Default remote scratch root',
      'settings.defaultRemoteScratchRootHint': 'VB_REMOTE_SCRATCH_ROOT used when a connection leaves its own remote scratch root empty. An absolute path is preferred; ~/ is resolved on the remote account before any upload (load() does not expand ~).',
      'settings.noConnections': 'No connections yet.',
      'settings.diagnostics': 'Diagnostics',
      'settings.diagnosticsOk': 'All checks passed.',
      'settings.diagnosticsFail': 'Some checks failed; see details in the tool result.',
      'section.tasks': 'Task queue',
      'tasks.empty': 'No watch tasks yet.',
      'tasks.history': 'History',
      'tasks.percent': 'Simulation progress',
      'tasks.eta': 'est:',
      'tasks.length': 'Estimated duration',
      'tasks.runs': 'Runs',
      'tasks.finalizing': 'Finalizing',
      'tasks.pending': 'Pending',
      'tasks.setup': 'Setting up',
      'tasks.processing': 'Processing',
      'tasks.running': 'Running',
      'tasks.finished': 'Finished',
      'tasks.failed': 'Failed',
      'tasks.hour': 'h',
      'tasks.minute': 'm',
      'tasks.second': 's',
      'mcp.wakeMethod': 'Wake up method',
      'mcp.only': 'MCP Only',
      'mcp.codexPath': 'Native Codex executable (blank searches host PATH)',
      'mcp.codexSettings': 'Codex settings',
      'mcp.codexLegacy': 'Single-thread key. Switch to agent-provided UUIDs for each watch',
      'mcp.codexResume': 'Allow agents to request resume after queueing',
      'mcp.codexHint': 'Only share this key with trusted agents. They supply the destination UUID per watch. Resume may start a model turn.',
      'mcp.codexInvalid': 'Not saved. Enter an absolute path ending in codex or codex.exe, or leave blank for PATH.',
      'tasks.elapsed': 'Elapsed',
      'tasks.startTime': 'Start',
      'tasks.endTime': 'ETA',
      'tasks.left': 'Remaining',
      'mcp.codexDraft': 'Not saved. Press Enter or leave these fields to save. Esc discards edits.',
      'tasks.session': 'Session',
      'tasks.key': 'MCP key',
      'tasks.unknownSource': 'Unknown source',
      'tasks.cleanHistory': 'Clear completed history',
      'tasks.confirmHistory': 'Delete all completed logs for this connection? Active watchers and pending acknowledgments will be kept.',
      'tasks.unknownConnection': 'Unknown connection',
      'tasks.kind.resource': 'server resource',
      'tasks.kind.simulation': 'simulation',
      'tasks.state.watching': 'watching',
      'tasks.state.satisfied': 'brief ready',
      'tasks.state.delivered': 'delivered',
      'tasks.state.undelivered': 'undelivered',
      'tasks.state.error': 'error',
      'tasks.state.stale': 'stale',
      'tasks.state.cancelled': 'cancelled',
      'tasks.next': 'next sample',
      'tasks.progress': 'consecutive',
      'tasks.lastSample': 'Latest sample',
      'tasks.noSample': 'no sample yet',
      'tasks.brief': 'brief',
      'tasks.brief.none': 'none yet',
      'tasks.briefState.pending': 'pending',
      'tasks.briefState.leased': 'claimed',
      'tasks.briefState.acked': 'acknowledged',
      'tasks.briefState.undelivered': 'undelivered',
      'tasks.clean': 'Clean',
      'tasks.showBrief': 'Show brief',
      'tasks.hideBrief': 'Hide brief',
    }

    const zh = {
      'tab.title': 'Virtuoso Bridge',
      'tab.description': 'virtuoso-bridge-lite 的连接、已接入智能体、缓存和进行中的操作。',
      'runtime.title': 'Virtuoso Bridge',
      'runtime.description': '实时显示连接、守护进程、智能体和操作状态。',
      'runtime.open': '切换 Virtuoso 桥接运行时面板',
      'api.title': '桥接调用',
      'api.skill': 'SKILL 代码',
      'api.arguments': '参数',
      'script.title': '脚本',
      'script.code': '代码',
      'script.result': '结果',
      'script.running': '运行中...',
      'script.failed': '失败',
      'script.stopped': '已停止',
      'script.noResult': '无结果',
      'script.inspect': '查看调用',
      'api.title': '桥接调用',
      'api.skill': 'SKILL 代码',
      'api.arguments': '参数',
      'config.title': 'Virtuoso Bridge 配置',
      'config.sidebarTitle': 'Virtuoso Bridge 配置',
      'config.intro': '连接 Virtuoso 会话并管理桥接。',
      'config.open': '打开设置',
      'config.github': 'GitHub 项目',
      'config.basedOn': '本插件基于 ',
      'open': '打开 Virtuoso 桥接仪表盘',
      'settings.title': 'Virtuoso 桥接',
      'loading': '正在加载 Virtuoso 桥接状态…',
      'live': '实时',
      'polling': '轮询',
      'refresh': '刷新',
      'more': '更多操作',
      'attention.title': '需要处理',
      'retry': '重试',
      'none': '无',
      'cancel': '取消',
      'save': '保存',
      'saving': '保存中…',
      'delete': '删除',
      'edit': '编辑',
      'test': '测试',
      'test.ready': '目标已就绪',
      'test.sshOnly': 'SSH 可达，但目标未就绪',
      'test.failed': '连接测试失败',
      'test.ssh': 'SSH',
      'test.python': '远端 Python',
      'test.scratch': '暂存根目录',
      'test.daemon': '守护进程',
      'test.hint': '提示',
      'test.hostKey': '需要确认主机密钥',
      'deploy.guidance': '固定旧端口部署（不可自动发现）：',
      'add': '添加',
      'start': '启动',
      'stop': '停止',
      'restart': '重启',
      'install': '安装',
      'repair': '修复',
      'update': '更新',
      'diagnose': '诊断',
      'clear': '清理',
      'section.connections': '服务器连接',
      'section.agents': '智能体活动',
      'section.watched': '监控中的任务',
      'runtime.show': '打开 Virtuoso 桥接面板',
      'section.caches': '本地缓存存储',
      'section.storage': '存储',
      'section.actions': '进行中的操作',
      'section.logs': '最近活动',
      'section.globalHistory': '活动',
      'mcp.title': 'MCP 服务器',
      'mcp.enabled': '已启用',
      'mcp.disabled': '未启用',
      'mcp.enable': '启用',
      'mcp.disable': '禁用',
      'mcp.profile.readonly': '只读',
      'mcp.profile.core': '核心',
      'mcp.profile.extended': '扩展',
      'mcp.scope.readOnly': '只读',
      'mcp.scope.standard': '标准',
      'mcp.scope.admin': '管理',
      'mcp.endpoint': '端点',
      'mcp.port': '固定回环端口 (1024–65535)。按回车应用后，请重新连接客户端。',
      'mcp.tokens': '已签发令牌',
      'mcp.tokensHint': '每行一个令牌，拥有各自的名称、工具集与访问范围；点击“显示”可查看密钥，它建立的会话折叠在下方。',
      'mcp.noTokens': '尚未签发令牌。',
      'mcp.tokenCreate': '签发令牌',
      'mcp.tokenName': '名称',
      'mcp.tokenToolset': '工具集',
      'mcp.tokenAccess': '访问范围',
      'mcp.tokenColumn': '令牌',
      'mcp.tokenLastUsed': '最近使用',
      'mcp.tokenSet': '已配置令牌',
      'mcp.noToken': '未配置令牌',
      'mcp.created': '创建于',
      'mcp.edit': '编辑',
      'mcp.invalidate': '作废',
      'mcp.show': '显示',
      'mcp.hide': '隐藏',
      'mcp.newSecret': '新密钥',
      'mcp.secretMissing': '该令牌签发时没有保存密钥，因此无法显示。可为它签发一个新密钥。',
      'mcp.secretHidden': '请先显示令牌再复制。',
      'mcp.jsonHidden': '请先显示令牌：没有密钥的配置几乎没有用处。',
      'mcp.copy': '复制',
      'mcp.copyJson': '复制 JSON',
      'mcp.copied': '已复制',
      'mcp.activities': '活动',
      'mcp.client': '客户端',
      'mcp.calls': '调用',
      'mcp.lastSeen': '最近活动',
      'mcp.close': '关闭',
      'mcp.disabledHint': '启用后本地 MCP 客户端才能连接。',
      'settings.hybrid': '使用混合模式的 DSH 工具',
      'settings.blockGoal': '监控任务期间暂停自动目标检查',
      'settings.blockGoalHint': '会话的最后一个监控任务结束或关闭此选项时，自动恢复对该会话中未更改目标的检查。',
      'settings.hybridHint': '合并监控操作。保存并重启 DSH 后生效。关闭时保留所有独立工具。',
      'mcp.hybrid': '使用混合模式的 MCP 工具',
      'mcp.hybridHint': '新会话按需查询低频操作。如客户端需要独立工具名或严格的参数结构，请关闭此选项。',
      'mcp.parityTools': '同时提供与标准 MCP 列表一致的工具名',
      'mcp.parityToolsHint': '这些动词只为与上游 MCP 服务器的工具列表保持一致而存在；关闭后只保留 DSH 工具。',
      'mcp.delivery': '投递方式',
      'mcp.delivery.handles': '任务句柄',
      'mcp.delivery.wait': '长轮询',
      'mcp.delivery.pull': '拉取',
      'watcher.title': '任务监视器',
      'watcher.enable': '监视长期条件并唤醒智能体',
      'watcher.hint': '关闭后会关闭账本并隐藏所有监视工具，直到再次开启。',
      'watcher.unavailable': '无法打开账本；请查看插件日志。',
      'history.script': '脚本',
      'history.runtime': '运行时',
      'history.connection': '连接',
      'history.setup': '设置',
      'history.shell': 'Shell',
      'history.tool': '工具',
      'history.operation': '操作',
      'history.noHistory': '尚无已完成历史。',
      'history.running': '运行中',
      'history.operations': '操作',
      'history.code': '代码',
      'history.input': '输入',
      'history.result': '结果',
      'history.details': '详情',
      'history.loading': '加载中…',
      'history.noResult': '暂无结果。',
      'history.noContent': '暂无内容。',
      'section.setup': '环境',
      'section.defaults': '默认设置',
      'section.credentials': '凭据',
      'setup.installed': '隔离环境已就绪',
      'setup.openHint': '打开设置以安装或修复环境。',
      'setup.notInstalled': '尚未安装 virtuoso-bridge 隔离环境。',
      'setup.installing': '正在安装…',
      'setup.pythonRequirement': '创建环境前需要 Python 3.9 或更高版本。请安装受支持的 Python，或在环境设置中指定 Python 可执行文件。',
      'setup.source': '来源',
      'setup.venv': '虚拟环境',
      'setup.python': 'Python',
      'setup.version': '软件包',
      'setup.log': '安装日志',
      'setup.sourceAndLog': '来源与安装日志',
      'setup.emptyLog': '尚未执行安装。',
      'setup.error': '环境问题',
      'setup.mode.bundled': '内置源码（钉住的子模块）',
      'setup.mode.local': '本地开发仓库',
      'setup.mode.git': 'Git 仓库',
      'setup.modeHint': '内置模式安装钉住的 virtuoso-bridge-lite/ 子模块源码，需要先检出该子模块；Git 与本地模式跟随你的仓库。',
      'setup.localPath': '本地仓库路径',
      'setup.repoUrl': 'Git 仓库地址',
      'setup.gitRef': 'Git 引用',
      'setup.pythonPath': 'Python 可执行文件',
      'setup.agentDocs': '智能体文档',
      'setup.recreate': '安装前重建虚拟环境',
      'setup.cacheDir': '本地缓存目录',
      'setup.cacheDirHint': '存放 pip 轮子、Git 检出、脚本任务和大结果。虚拟环境、设置和日志仍留在数据目录。现有文件不会移动。',
      'setup.cacheDirDefault': '使用数据目录',
      'setup.browse': '浏览…',
      'setup.backendsTitle': 'SSH 后端',
      'setup.preflight': '刷新后端',
      'conn.empty': '尚无服务器连接。在下方或“设置 → Virtuoso 桥接”中添加。',
      'conn.add': '添加连接',
      'conn.new': '新连接',
      'conn.name': '名称',
      'conn.host': '服务器主机',
      'conn.user': 'SSH 用户',
      'conn.port': '守护进程端口',
      'conn.portHint': '留空则按 SSH 用户名生成（桥接使用用户名的 SHA-1，范围 65000–65499）。',
      'conn.portAuto': '按 SSH 用户名生成端口',
      'conn.autoSessions': '自动会话（守护进程使用系统分配端口）',
      'conn.autoSessionsHint': '启用实例发现。不要设置固定守护进程端口；可选按远程工作目录过滤，或直接选择一个实例端口。',
      'conn.instancePort': '实例端口选择',
      'conn.instancePortHint': '可选。只选择一个已发现实例；留空表示使用唯一匹配项。',
      'conn.remoteWorkDir': '远程工作目录过滤',
      'conn.remoteWorkDirHint': 'VB_REMOTE_WORK_DIR：用于缩小自动会话发现范围的远程绝对路径。',
      'conn.daemonSetup': '共享守护进程安装',
      'conn.daemonSetupHint': 'VB_DAEMON_SETUP：可选的共享 virtuoso_setup.il（由 install-daemon 安装）。',
      'conn.remoteScratchRoot': '远程暂存根目录',
      'conn.remoteScratchRootHint': 'VB_REMOTE_SCRATCH_ROOT：部署、记录和发现的共享父目录；建议使用绝对路径，~/ 会在任何上传前于远端账号解析（Virtuoso 的 load() 不会展开 ~）。',
      'conn.sshProxy': 'SSH 代理',
      'conn.sshProxyHint': '仅 Paramiko：第一跳使用 socks5://host:port。',
      'conn.sshMaxSessions': '最大 SSH 会话数',
      'conn.brokerHint': 'Paramiko 让脚本和监视任务按目标主机共享已认证的 SSH 连接。守护进程隧道保持独立。',
      'conn.broker': 'SSH 命令代理',
      'conn.brokerCounts': '连接成功次数 / 调用次数 / 连接失败次数',
      'conn.openSshWarning': 'OpenSSH 可能导致重复 SSH 登录',
      'conn.switchBackend': '如需让命令和监视任务复用 SSH 连接，请逐一编辑上述连接，将 SSH 后端改为 paramiko，保存后重启正在运行的实例。',
      'conn.daemonHost': '守护进程主机',
      'conn.deployHost': '部署主机',
      'conn.guiHost': 'GUI 主机',
      'conn.clientId': '客户端标识',
      'conn.autoBadge': '自动会话',
      'conn.subInstances': '工作目录子实例',
      'conn.subInstancesHint': '每个工作目录对应一个独立的 Virtuoso CIW 子实例，使用系统分配的守护进程端口；按工作目录选择，无需指定端口。',
      'conn.addSub': '添加工作目录',
      'conn.subName': '子实例名称',
      'conn.subWorkDir': '远程工作目录',
      'conn.removeSub': '移除工作目录',
      'conn.noSubInstances': '尚无工作目录子实例。',
      'instances.title': '已发现的 Virtuoso 实例',
      'instances.discover': '发现实例',
      'instances.empty': '未发现实例。',
      'instances.port': '端口',
      'instances.pid': 'Virtuoso PID',
      'instances.workDir': '工作目录',
      'instances.instance': '实例',
      'instances.use': '使用此实例',
      'instances.selected': '已选择',
      'instances.selectHint': '选择实例后，其端口会保存为连接的实例选择器；随后启动运行时。',
      'instances.failed': '实例发现失败',
      'instances.choose': '选择实例',
      'instances.loading': '正在通过 SSH 发现实例…',
      'instances.refresh': '刷新实例',
      'instances.scanAll': '扫描全部工作目录',
      'instances.scanning': '扫描中…',
      'instances.scopeHint': '当前只显示配置工作目录下的实例；扫描全部工作目录可查看服务器上的其余实例。',
      'instances.match': '匹配工作目录',
      'instances.ownedBy': '已配置为',
      'instances.addConnection': '添加为连接',
      'instances.draftHint': '使用上方服务器信息执行只读 SSH 发现；选择实例会自动填入其工作目录和端口。',
      'instances.detectedTitle': '已检测到但尚未添加的会话',
      'instances.detectedHint': '这些 CIW 正在该服务器上运行，但插件中还没有对应连接。',
      'instances.allConfigured': '所有检测到的实例都已有连接。',
      'instances.startHint': '发现了多个实例，请选择此连接应使用的实例。',
      'instances.hostStale': 'Virtuoso Bridge 宿主仍在运行旧版本。请重启 DSH 以加载更新后的宿主端，然后重新发现。',
      'instances.badRemotePython': '用于发现的远端 python 是无法执行 Python 代码的包装脚本。请在服务器的 PATH 中优先提供真实的 Python 3 路径（例如 /usr/bin/python3），然后重新发现。',
      'instances.setupHint': '在目标 CIW 中加载：',
      'instances.selectedScope': '已选实例',
      'conn.serverConnections': '个连接',
      'conn.detectSessions': '检测会话',
      'conn.newOnServer': '在此服务器上新建连接',
      'conn.addedFromDiscovery': '由发现的实例创建',
      'deploy.title': '守护进程部署',
      'deploy.deploy': '部署守护进程设置',
      'deploy.replace': '替换设置',
      'deploy.shared': '使用共享守护进程设置（install-daemon）；客户端不能替换。',
      'deploy.ready': '守护进程设置已准备。',
      'deploy.loadHint': '在目标空闲 CIW 中加载以下命令，然后重启运行时：',
      'deploy.copy': '复制加载命令',
      'deploy.dismiss': '关闭提示',
      'deploy.confirmReplace': '替换不同的生成文件？桥接会保留旧版本。',
      'deploy.conflictTitle': '现有守护进程设置不同',
      'deploy.conflictHint': '要覆盖远端生成的设置吗？旧版本会保留为备份。',
      'deploy.overwrite': '覆盖',
      'deploy.localDaemon': '新守护进程',
      'deploy.remoteDaemon': '现有守护进程',
      'deploy.versionUnknown': '版本未知',
      'conn.sshPort': 'SSH 端口',
      'conn.localPort': '本地隧道端口',
      'conn.jumpHost': '跳板机',
      'conn.jumpUser': '跳板机用户',
      'conn.backend': 'SSH 后端',
      'conn.identityFile': 'SSH 私钥文件',
      'conn.spectreHost': 'Spectre 主机',
      'conn.envShell': '远端 shell',
      'conn.envShell.auto': '自动检测',
      'conn.envShell.csh': 'csh',
      'conn.envShell.sh': 'sh',
      'conn.envShellHint': '自动在 csh 与 sh 下加载 Cadence 环境脚本，并选择能找到 virtuoso 的那个。',
      'conn.cadenceEnvScript': 'Cadence 环境脚本',
      'conn.cadenceEnvScriptHint': 'VB_CADENCE_CSHRC：用于设置 Cadence 环境的站点脚本（csh 或 sh）。',
      'conn.detectShell': '检测 shell',
      'conn.detectedShell': '已检测 shell',
      'conn.notes': '备注',
      'conn.token': '守护进程令牌',
      'conn.tokenStored': '此连接已存储守护进程令牌。',
      'conn.tokenHint': '留空表示保留已存值。令牌由 DSH 凭据服务保存，之后不会显示。',
      'conn.clearToken': '清除已存令牌',
      'conn.identityHint': '可选。用于生成该连接专用的 SSH 配置；默认仍使用系统 ssh。',
      'conn.kind.local': '本地 Virtuoso',
      'conn.kind.remote': '远程服务器',
      'conn.ciwHint': '在 Virtuoso CIW 中执行以下命令后刷新：',
      'conn.dialogHint': 'CIW 弹窗正在阻塞桥接：',
      'conn.dialogClickHint': '请在 Virtuoso 窗口中点击或回答该弹窗，然后刷新。不要因此重装守护进程。',
      'conn.daemonLostHint': '守护进程在连接后停止响应。请检查 CIW 是否被弹窗、正在执行的命令或已崩溃的会话阻塞。',
      'conn.dialogUnknownHint': '守护进程未响应，且无法完成弹窗检查。',
      'conn.default': '默认',
      'conn.autoStart': 'DSH 启动时自动连接',
      'conn.advancedNetwork': '高级网络',
      'conn.advancedRoles': '主机角色与环境',
      'conn.deleteConfirm': '删除此连接？已存储的令牌也会被移除。',
      'conn.hostKey': 'SSH 主机密钥',
      'conn.hostKeyUnknown': '此服务器尚未被信任。连接前请确认指纹。',
      'conn.hostKeyChanged': '服务器提供的密钥与 known_hosts 不同。请先与管理员核实，再替换旧条目。',
      'conn.trust': '信任并启动',
      'conn.trustHint': '只信任你已通过其他渠道核实的指纹。这会把密钥追加到 ~/.ssh/known_hosts。',
      'conn.fingerprint': '指纹',
      'conn.details': '详情',
      'conn.tunnel': 'SSH 隧道',
      'conn.tunnelUp': '已连通',
      'conn.tunnelDown': '已断开',
      'conn.tunnelLostHint': '插件托管的 SSH 隧道已退出，桥接没有可用的转发。请重启运行时以重新打开。',
      'conn.failureDetails': '失败详情',
      'conn.sshPortShort': 'SSH',
      'backends.title': 'SSH 后端',
      'backends.openssh': 'OpenSSH',
      'backends.paramiko': 'Paramiko',
      'backends.missing': '未找到',
      'backends.installed': '已安装',
      'backends.installAnyway': '仅使用 Paramiko 安装',
      'backends.confirmMissing': 'PATH 中未找到 OpenSSH（ssh）。是否继续安装 Paramiko 后端？OpenSSH 后端在安装 ssh 之前不可用。',
      'backends.extraHint': '默认会从桥接的 ssh extra 安装 Paramiko 与 PySocks。',
      'backends.installExtra': '默认安装 Paramiko SSH 扩展',
      'agents.empty': '尚无智能体使用运行时。',
      'agents.inactive': '非活跃',
      'agents.active': '活跃',
      'agents.current': '当前',
      'agents.openHint': '双击打开此会话',
      'agents.calls': '次调用',
      'agents.last': '最近使用',
      'agents.live': '在线',
      'agents.offline': '已关闭',
      'caches.empty': '尚无缓存目录。',
      'caches.files': '个文件',
      'caches.free': '可用空间',
      'caches.truncated': '部分统计',
      'actions.empty': '尚无操作。',
      'actions.clear': '清除历史',
      'actions.running': '进行中',
      'logs.empty': '尚无活动。',
      'logs.clear': '清除日志',
      'state.starting': '启动中',
      'state.connecting': '连接中',
      'state.waiting': '等待 CIW',
      'state.needs-trust': '等待确认主机密钥',
      'daemon.title': '守护进程',
      'daemon.ready': '响应正常',
      'daemon.noResponse': '无响应',
      'daemon.authFailed': '认证失败',
      'daemon.unreachable': '不可达',
      'daemon.unknown': '未检查',
      'state.running': '运行中',
      'state.stopping': '停止中',
      'state.stopped': '已停止',
      'state.error': '错误',
      'state.succeeded': '成功',
      'state.failed': '失败',
      'state.cancelled': '已取消',
      'state.timeout': '超时',
      'state.interrupted': '已中断',
      'action.install': '安装',
      'action.diagnose': '诊断',
      'error.title': '操作失败',
      'error.setup': '无法加载仪表盘状态。',
      'error.timeout': '仪表盘响应超时。服务器操作可能仍在进行，请刷新以查看结果。',
      'settings.intro': '配置受管的 virtuoso-bridge-lite 环境、服务器连接和持久凭据。智能体可通过 virtuoso_bridge_* 工具执行相同操作。',
      'settings.sourceSave': '保存来源',
      'settings.settingsSave': '保存默认值',
      'settings.connectionSave': '保存连接',
      'settings.installedAt': '安装时间',
      'settings.autoInstall': '首次启动前自动安装',
      'settings.logToCiw': '将桥接调用记录到 Virtuoso CIW',
      'settings.ciwReport': '将 CIW 的警告/错误随结果一并报告',
      'settings.maxScripts': '同时运行的脚本数',
      'settings.defaultConnection': '默认连接',
      'settings.autoStartHint': '勾选的连接会在 DSH 启动时自动启动。',
      'settings.defaultRemoteScratchRoot': '默认远程暂存根目录',
      'settings.defaultRemoteScratchRootHint': '当连接未设置自己的远程暂存根目录时使用 VB_REMOTE_SCRATCH_ROOT；建议使用绝对路径，~/ 会在任何上传前于远端账号解析（load() 不会展开 ~）。',
      'settings.noConnections': '尚无连接。',
      'settings.diagnostics': '诊断',
      'settings.diagnosticsOk': '所有检查通过。',
      'settings.diagnosticsFail': '部分检查失败；详见工具返回结果。',
      'section.tasks': '任务队列',
      'tasks.empty': '暂无监视任务。',
      'tasks.history': '历史记录',
      'tasks.percent': '仿真进度',
      'tasks.eta': '剩:',
      'tasks.length': '预计总时长',
      'tasks.runs': '运行明细',
      'tasks.finalizing': '正在收尾',
      'tasks.pending': '等待中',
      'tasks.setup': '准备中',
      'tasks.processing': '处理中',
      'tasks.running': '运行中',
      'tasks.finished': '已完成',
      'tasks.failed': '失败',
      'tasks.hour': '小时',
      'tasks.minute': '分',
      'tasks.second': '秒',
      'mcp.wakeMethod': '唤醒方式',
      'mcp.only': '仅 MCP',
      'mcp.codexPath': 'Codex 原生可执行文件（留空搜索主机 PATH）',
      'mcp.codexSettings': 'Codex 设置',
      'mcp.codexLegacy': '当前绑定单个会话。切换为由智能体为每个监控任务提供 UUID',
      'mcp.codexResume': '允许智能体请求在入队后恢复会话',
      'mcp.codexHint': '仅向可信智能体提供此密钥。智能体为每个监控任务指定目标会话 UUID。恢复会话可能触发模型调用。',
      'mcp.codexInvalid': '尚未保存。请输入以 codex 或 codex.exe 结尾的绝对路径，或留空搜索 PATH。',
      'tasks.elapsed': '已用时间',
      'tasks.startTime': '开始时间',
      'tasks.endTime': '预计完成',
      'tasks.left': '剩余时间',
      'mcp.codexDraft': '尚未保存。按回车或离开这些字段即可保存，按 Esc 放弃修改。',
      'tasks.session': '会话',
      'tasks.key': 'MCP 密钥',
      'tasks.unknownSource': '未知来源',
      'tasks.cleanHistory': '清空已结束的历史记录',
      'tasks.confirmHistory': '清空此连接下所有已结束的记录？运行中和等待确认的任务将保留。',
      'tasks.unknownConnection': '未知连接',
      'tasks.kind.resource': '服务器资源',
      'tasks.kind.simulation': '仿真',
      'tasks.state.watching': '监视中',
      'tasks.state.satisfied': '简报就绪',
      'tasks.state.delivered': '已送达',
      'tasks.state.undelivered': '未送达',
      'tasks.state.error': '错误',
      'tasks.state.stale': '已失效',
      'tasks.state.cancelled': '已取消',
      'tasks.next': '下次采样',
      'tasks.progress': '连续满足',
      'tasks.lastSample': '最近采样',
      'tasks.noSample': '尚无采样',
      'tasks.brief': '简报',
      'tasks.brief.none': '暂无',
      'tasks.briefState.pending': '待领取',
      'tasks.briefState.leased': '已领取',
      'tasks.briefState.acked': '已确认',
      'tasks.briefState.undelivered': '未送达',
      'tasks.clean': '清理',
      'tasks.showBrief': '查看简报',
      'tasks.hideBrief': '隐藏简报',
    }

    const CSS = `
.vb-main-panel{height:100%;min-height:0;padding-top:var(--dsh-frame-top-clearance,0px);overflow:hidden;background:var(--dsw-alias-bg-base, transparent);box-sizing:border-box}
.vb-main-panel .vb-root{height:100%;max-height:100%}
.vb-panel-icon{display:block;color:currentColor}
.vb-root{align-self:stretch;display:flex;flex-direction:column;gap:12px;padding:14px;color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.45;box-sizing:border-box;height:100%;min-height:0;max-height:calc(100vh - 16px);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-gutter:stable}
.vb-root *{box-sizing:border-box}
.vb-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.vb-title{font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px;min-width:0}
.vb-sub{color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vb-live{display:inline-flex;align-items:center;gap:5px;color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap}
.vb-live-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}
.vb-live-dot.off{background:var(--dsw-alias-state-idle-primary)}
.vb-section{display:flex;flex-direction:column;gap:8px;min-width:0}
.vb-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.vb-section-fold{display:inline-flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;min-width:0}
.vb-section-fold:hover .vb-section-title{color:var(--dsw-alias-label-primary)}
.vb-chevron{width:10px;color:var(--dsw-alias-label-secondary);font-size:10px}
.vb-section-title{font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.vb-count{color:var(--dsw-alias-label-secondary);font-size:11px}
.vb-card{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0}
.vb-card.flat{background:transparent}
.vb-row{display:flex;align-items:center;gap:8px;min-width:0}
.vb-between{justify-content:space-between}
.vb-wrap{flex-wrap:wrap}
.vb-gap4{gap:4px}.vb-gap6{gap:6px}
.vb-grow{flex:1;min-width:0}
.vb-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.vb-muted{color:var(--dsw-alias-label-secondary);font-size:11px}
.vb-strong{font-weight:600}
.vb-ellipsis{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.vb-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-state-idle-primary)}
.vb-dot.running{background:var(--dsw-alias-state-success-primary)}
.vb-dot.waiting{background:var(--dsw-alias-state-warn-primary)}
.vb-dot.needs-trust{background:var(--dsw-alias-state-warn-primary)}
.vb-dot.starting,.vb-dot.connecting,.vb-dot.stopping{background:var(--dsw-alias-brand-primary)}
.vb-dot.error{background:var(--dsw-alias-state-error-primary)}
.vb-pill{display:inline-flex;align-items:center;border-radius:999px;padding:1px 7px;font-size:10px;line-height:1.6;white-space:nowrap;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.vb-pill.running,.vb-pill.succeeded{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.vb-pill.waiting{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.vb-pill.needs-trust{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.vb-pill.error,.vb-pill.failed,.vb-pill.timeout{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.vb-pill.starting,.vb-pill.connecting,.vb-pill.stopping{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.vb-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:7px;padding:3px 9px;font-size:11px;line-height:1.5;cursor:pointer;font-family:inherit;white-space:nowrap}
.vb-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.vb-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.vb-btn[disabled]{opacity:.5;cursor:default}
.vb-btn.primary{background:transparent;border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.vb-btn.danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.vb-btn.ghost{background:transparent}
.vb-page-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding-bottom:4px}
.vb-page-title{font-size:20px;line-height:1.3;font-weight:650;letter-spacing:-.01em;margin:0;color:var(--dsw-alias-label-primary)}
.vb-page-sub{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);margin:4px 0 0;max-width:640px}
.vb-hint{border-left:2px solid var(--dsw-alias-state-warn-primary);padding:4px 8px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-radius:0 6px 6px 0;font-size:11px}
.vb-error{color:var(--dsw-alias-state-error-primary);font-size:11px;word-break:break-word}
.vb-banner{border:1px solid var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);border-radius:8px;padding:8px 10px;font-size:11px;display:flex;align-items:flex-start;gap:8px}
.vb-warn{border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;padding:9px 10px;font-size:11px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1)}
.vb-ok{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px 10px;font-size:11px;background:var(--dsw-alias-bg-layer-1)}
.vb-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;background:var(--dsw-alias-bg-layer-2);border-radius:5px;padding:2px 5px;word-break:break-all}
.vb-pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;line-height:1.5;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px;max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word;margin:0}
.vb-input{width:100%;appearance:none;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:5px 8px;font-size:11px;font-family:inherit;line-height:1.5}
.vb-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:0}
.vb-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.vb-label{font-size:10px;color:var(--dsw-alias-label-secondary);text-transform:uppercase;letter-spacing:.04em}
.vb-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.vb-grid.one{grid-template-columns:1fr}
.vb-check{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-primary)}
.vb-check input{accent-color:var(--dsw-alias-brand-primary);margin:0}
.vb-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.vb-spacer{height:1px;background:var(--dsw-alias-border-l1);margin:2px 0}
.vb-agent{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.vb-agent:last-child{border-bottom:none}
.vb-agent-group{border-bottom:1px solid var(--dsw-alias-border-l1);padding:4px 0 8px}
.vb-agent-group:last-child{border-bottom:none}
.vb-agent-head{display:flex;align-items:center;gap:8px;min-width:0;padding:4px 0;cursor:pointer;border:0;background:transparent;color:inherit;text-align:left;width:100%;font:inherit}
.vb-agent-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;border-radius:4px}
.vb-agent-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:500}
.vb-agent-group.inactive .vb-agent-name,.vb-agent-group.inactive .vb-agent-count,.vb-agent-group.inactive .vb-agent-last{color:var(--dsw-alias-label-secondary)}
.vb-agent-status{color:var(--dsw-alias-label-secondary);font-size:10px;flex:none}
.vb-agent-count{color:var(--dsw-alias-label-secondary);font-size:10px;flex:none}
.vb-agent-chevron{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:11px;flex:none}
.vb-agent-last{color:var(--dsw-alias-label-secondary);font-size:10px;padding-left:16px}
.vb-agent-ongoing{display:flex;flex-direction:column;gap:2px;margin:2px 0 0 16px}
.vb-agent-ongoing-item{display:flex;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-label-primary);font-size:11px}
.vb-agent-ongoing-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vb-op-pulse{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-state-success-primary);opacity:0;box-shadow:none;animation:vb-op-pulse 1.15s ease-in-out infinite}
@keyframes vb-op-pulse{0%,100%{opacity:0;box-shadow:none}50%{opacity:1;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 24%,transparent)}}
@media (prefers-reduced-motion: reduce){.vb-op-pulse{animation:none;opacity:1;box-shadow:none}}
.vb-history-list{display:flex;flex-direction:column;gap:2px;margin:4px 0 0 16px;padding-left:8px;border-left:1px solid var(--dsw-alias-border-l1)}
.vb-history-item{min-width:0}
.vb-history-head{display:flex;align-items:center;gap:6px;width:100%;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;padding:3px 0;cursor:pointer}
.vb-history-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;border-radius:4px}
.vb-history-type{color:var(--dsw-alias-label-secondary);font-size:10px;flex:none}
.vb-history-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}
.vb-history-state{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:10px;flex:none}
.vb-history-state[data-state="failed"],.vb-history-state[data-state="error"]{color:var(--dsw-alias-state-error-primary)}
.vb-history-state[data-state="succeeded"]{color:var(--dsw-alias-state-success-primary)}
.vb-history-chevron{color:var(--dsw-alias-label-secondary);font-size:11px;flex:none;margin-left:2px;width:12px;text-align:center}
.vb-history-body{display:flex;flex-direction:column;gap:5px;margin:1px 0 4px 14px}
.vb-history-section{display:flex;flex-direction:column;gap:2px;min-width:0}
.vb-history-section-label{color:var(--dsw-alias-label-secondary);font-size:10px}
.vb-history-code{margin:0 0 3px 0;padding:6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:10px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre;overflow:auto;max-height:260px;tab-size:2}
.vb-history-code[data-state="error"]{color:var(--dsw-alias-state-error-primary)}
.vb-history-empty{color:var(--dsw-alias-label-secondary);font-size:10px;padding:1px 0}
.vb-empty-history{color:var(--dsw-alias-label-secondary);font-size:10px;margin:4px 0 0 16px}
.vb-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 7px;font-size:10px;color:var(--dsw-alias-label-secondary)}
.vb-chip.daemon-ready{color:var(--dsw-alias-state-success, #2e7d32);border-color:var(--dsw-alias-state-success, #2e7d32)}
.vb-chip.daemon-no-response{color:var(--dsw-alias-state-warning, #a15c00);border-color:var(--dsw-alias-state-warning, #a15c00)}
.vb-chip.daemon-auth-failed{color:var(--dsw-alias-state-warning, #a15c00);border-color:var(--dsw-alias-state-warning, #a15c00)}
.vb-chip.daemon-unreachable{color:var(--dsw-alias-state-error, #c62828);border-color:var(--dsw-alias-state-error, #c62828)}
.vb-chip.tunnel-up{color:var(--dsw-alias-state-success, #2e7d32);border-color:var(--dsw-alias-state-success, #2e7d32)}
.vb-chip.tunnel-down{color:var(--dsw-alias-state-error, #c62828);border-color:var(--dsw-alias-state-error, #c62828)}
.vb-logline{display:flex;gap:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;padding:2px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.vb-logline:last-child{border-bottom:none}
.vb-logtime{color:var(--dsw-alias-label-secondary);flex:none}
.vb-logmsg{min-width:0;word-break:break-word}
.vb-logline.warn .vb-logmsg{color:var(--dsw-alias-state-warn-primary)}
.vb-logline.error .vb-logmsg{color:var(--dsw-alias-state-error-primary)}
.vb-settings{padding:32px 40px 56px;gap:24px;max-width:1040px;width:100%;margin:0 auto;height:100%;font-size:13px;line-height:1.55}
.vb-settings .vb-card{padding:16px 18px;gap:12px;border-radius:12px}
.vb-settings .vb-section-title{font-size:13px;font-weight:600;text-transform:none;letter-spacing:0;color:var(--dsw-alias-label-primary)}
.vb-settings .vb-section{gap:10px}
.vb-settings .vb-section-head{margin-top:2px}
.vb-settings .vb-btn{padding:5px 11px;font-size:12px;border-radius:8px}
.vb-settings .vb-input{padding:7px 9px;font-size:12px;border-radius:8px}
.vb-settings .vb-label{font-size:11px}
.vb-settings .vb-muted{font-size:12px}
.vb-open{appearance:none;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);width:24px;height:24px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.vb-open:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.vb-open:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.vb-tab-title{display:inline-flex;align-items:center;gap:5px;min-width:0;white-space:nowrap}
.vb-tab-title .vb-panel-icon{width:14px;height:14px;flex:none}
.vb-tab-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vb-open svg{width:16px;height:16px;display:block}
.vb-root{--vb-dur:140ms;--vb-ease:cubic-bezier(.2,0,0,1);font-size:13px;line-height:1.5}
.vb-main-panel{overflow-y:auto}
.vb-main-panel .vb-root{height:auto;max-height:none;min-height:100%;overflow:visible}
.vb-root :where(button,input,select,summary){font-family:inherit}
.vb-section-head{min-height:32px;gap:12px}
.vb-section-fold{flex:1 1 auto;min-width:0;min-height:32px;padding:4px 8px;margin-left:-8px;border-radius:7px;transition:background-color var(--vb-dur) var(--vb-ease)}
.vb-section-fold:hover{background:var(--dsw-alias-bg-layer-2)}
.vb-section-fold:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.vb-section-fold .vb-chevron{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;font-size:0}
.vb-section-fold .vb-chevron::before{content:"›";font-size:16px;line-height:1;transform:rotate(0deg);transition:transform var(--vb-dur) var(--vb-ease)}
.vb-section-fold[aria-expanded="true"] .vb-chevron::before{transform:rotate(90deg)}
.vb-section-title{font-size:13px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--dsw-alias-label-primary)}
.vb-count{font-size:11px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:0 7px;line-height:18px}
.vb-card{border-radius:10px;padding:14px 16px;gap:10px}
.vb-settings .vb-card{padding:14px 16px;gap:10px}
.vb-label{font-size:11px;font-weight:500;letter-spacing:0;text-transform:none;color:var(--dsw-alias-label-secondary)}
.vb-muted{font-size:12px}
.vb-settings .vb-muted{font-size:12px}
.vb-mono{font-size:12px}
.vb-pill,.vb-chip{font-size:11px;padding:1px 8px;transition:background-color var(--vb-dur) var(--vb-ease),border-color var(--vb-dur) var(--vb-ease),color var(--vb-dur) var(--vb-ease)}
.vb-btn{min-height:28px;padding:4px 10px;font-size:12px;border-radius:8px;transition:background-color var(--vb-dur) var(--vb-ease),border-color var(--vb-dur) var(--vb-ease),color var(--vb-dur) var(--vb-ease)}
.vb-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.vb-btn.primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-layer-1,#fff)}
.vb-btn.primary:hover{filter:brightness(1.06)}
.vb-btn.danger{background:transparent;border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.vb-input{min-height:30px;padding:6px 9px;font-size:12px;border-radius:8px;transition:border-color var(--vb-dur) var(--vb-ease),box-shadow var(--vb-dur) var(--vb-ease)}
.vb-input:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent)}
.vb-chip.daemon-ready{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.vb-chip.daemon-no-response,.vb-chip.daemon-auth-failed{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.vb-chip.daemon-unreachable{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.vb-chip.tunnel-up{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.vb-chip.tunnel-down{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.vb-settings{height:auto;min-height:100%;max-height:none;overflow:visible}
.vb-page-title{font-size:24px;font-weight:600;letter-spacing:-.02em}
.vb-page-sub{max-width:620px;font-size:13px;line-height:1.55}
.vb-page-header{padding-bottom:8px}
.vb-link{color:var(--dsw-alias-brand-primary);font-size:12px;text-decoration:none;display:inline-flex;align-items:center;gap:4px;min-height:28px;padding:0 4px;border-radius:6px}
.vb-link:hover{text-decoration:underline;background:var(--dsw-alias-bg-layer-2)}
.vb-link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.vb-settings{gap:20px;padding:36px 40px 64px}
.vb-settings>header{order:0}
.vb-settings>.vb-banner{order:0}
.vb-settings>.vb-order-connections{order:1}
.vb-settings>.vb-order-environment{order:2}
.vb-settings>.vb-order-defaults{order:3}
.vb-settings>.vb-order-storage{order:4}
.vb-settings>.vb-order-watcher{order:5}
.vb-settings>.vb-order-mcp{order:6}
.vb-settings>.vb-order-activity{order:7}
.vb-token-grid{display:grid;grid-template-columns:minmax(96px,1.3fr) minmax(92px,1fr) minmax(92px,1fr) minmax(116px,1fr) minmax(150px,1.6fr) auto auto auto;gap:6px 8px;align-items:center;min-width:0;overflow-x:auto}
.vb-token-wake{display:contents}
.vb-token-grid .vb-input{min-height:26px;padding:3px 6px}
.vb-token-name{display:flex;align-items:center;gap:6px;min-width:0}
.vb-token-name .vb-token-edit{opacity:0;transition:opacity var(--vb-dur) var(--vb-ease)}
.vb-token-name:hover .vb-token-edit,.vb-token-name:focus-within .vb-token-edit{opacity:1}
.vb-token-secret{display:flex;align-items:center;gap:6px;min-width:0}
.vb-token-secret .vb-btn{flex:none}
.vb-token-activity{grid-column:1/-1;min-width:0;margin:0 0 2px 16px;padding-left:8px;border-left:1px solid var(--dsw-alias-border-l1)}
.vb-token-activity-head{display:flex;align-items:center;gap:6px;width:100%;min-width:0;padding:2px 0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;text-align:left;cursor:pointer}
.vb-token-activity-head:hover{color:var(--dsw-alias-label-primary)}
.vb-token-activity-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;border-radius:4px}
.vb-token-activity-body{display:flex;flex-direction:column;gap:4px;padding:2px 0 4px}
.vb-project-credit{order:8;margin-top:auto;padding:18px 0 4px;border-top:1px solid var(--dsw-alias-border-l1);text-align:center;color:var(--dsw-alias-label-secondary);font-size:12px}
.vb-project-credit a{color:var(--dsw-alias-brand-primary);text-decoration:none}
.vb-project-credit a:hover{text-decoration:underline}
.vb-section-body{display:flex;flex-direction:column;gap:10px;animation:vb-rise 150ms var(--vb-ease)}
.vb-settings .vb-section{gap:12px}
.vb-settings .vb-section+ .vb-section{margin-top:4px}
.vb-hint{font-size:12px;line-height:1.5;padding:6px 10px;border-radius:0 7px 7px 0}
.vb-error,.vb-logline{font-size:11px}
.vb-logline{gap:10px;padding:5px 0;border-bottom-color:color-mix(in srgb,var(--dsw-alias-border-l1) 65%,transparent)}
.vb-actions{gap:8px}
.vb-field{gap:6px}
.vb-section-fold,.vb-agent-head,.vb-history-head,.vb-content-head{transition:background-color var(--vb-dur) var(--vb-ease),color var(--vb-dur) var(--vb-ease)}
.vb-agent-head{border-radius:7px;padding:5px 6px;margin-left:-6px}
.vb-agent-head:hover{background:var(--dsw-alias-bg-layer-2)}
.vb-agent-group{border-left:2px solid transparent;padding:4px 0 8px 8px;margin-left:-10px;border-radius:0 7px 7px 0;transition:background-color var(--vb-dur) var(--vb-ease),border-color var(--vb-dur) var(--vb-ease)}
.vb-agent-group.current{border-left-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,transparent)}
.vb-agent-group.current .vb-agent-name{font-weight:600}
.vb-agent-badge{font-size:10px;color:var(--dsw-alias-brand-primary);border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent);border-radius:999px;padding:0 6px;line-height:17px;flex:none}
.vb-agent-last{font-size:11px;display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.vb-agent-last-time{white-space:nowrap}
.vb-agent-servers{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px;min-width:0}
.vb-server-pill{display:inline-flex;align-items:center;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:0 7px;font-size:10px;line-height:18px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1)}
.vb-server-pill.inactive{color:var(--dsw-alias-label-tertiary);border-color:color-mix(in srgb,var(--dsw-alias-border-l1) 65%,transparent);background:transparent;opacity:.8}
.vb-agent-count,.vb-agent-status{font-size:11px}
.vb-history-head:hover{background:var(--dsw-alias-bg-layer-2);border-radius:6px}
.vb-history-label,.vb-history-type,.vb-history-state{font-size:11px}
.vb-history-code{font-size:11px;border-radius:7px;background:var(--dsw-alias-bg-layer-2)}
.vb-advanced{border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px;margin-top:2px}
.vb-advanced>summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:12px;list-style:none;display:flex;align-items:center;gap:6px;min-height:28px}
.vb-advanced>summary::-webkit-details-marker{display:none}
.vb-advanced>summary::before{content:"›";font-size:16px;line-height:1;transition:transform var(--vb-dur) var(--vb-ease);transform:rotate(0)}
.vb-advanced[open]>summary::before{transform:rotate(90deg)}
.vb-advanced[open]>summary{color:var(--dsw-alias-label-primary)}
.vb-attention{display:flex;align-items:flex-start;gap:10px;padding:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,transparent);border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,var(--dsw-alias-bg-layer-1));animation:vb-rise 160ms var(--vb-ease)}
.vb-attention .vb-strong{font-size:12px}
.vb-attention .vb-muted{font-size:12px;line-height:1.45}
@keyframes vb-rise{from{opacity:0;transform:translateY(2px)}to{opacity:1;transform:none}}
.vb-session-watch{display:inline-grid;place-items:center;position:relative;flex:none;width:18px;height:18px;font:700 8px/1 system-ui;letter-spacing:-.3px;color:var(--dsw-alias-state-success-primary);pointer-events:none}
.vb-session-watch::before{content:"";position:absolute;inset:0;border:2px dotted currentColor;border-radius:50%;mask-image:conic-gradient(transparent,currentColor);animation:vb-watch-orbit 1.2s linear infinite}
@keyframes vb-watch-orbit{to{transform:rotate(1turn)}}
.vb-session-watch-action{display:inline-grid;place-items:center;padding:1px;border:none;background:none;cursor:pointer;border-radius:50%}
@media(prefers-reduced-motion:reduce){.vb-session-watch::before{animation:none;mask-image:none}}
.vb-storage-summary{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.vb-menu{position:relative;display:inline-flex}
.vb-menu>summary{list-style:none;cursor:pointer;min-width:28px;min-height:28px;padding:4px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;background:var(--dsw-alias-bg-layer-1);transition:background-color var(--vb-dur) var(--vb-ease)}
.vb-menu>summary::-webkit-details-marker{display:none}
.vb-menu>summary:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.vb-menu[open]>summary{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.vb-menu-pop{position:absolute;right:0;top:calc(100% + 4px);z-index:20;min-width:150px;padding:5px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 24px color-mix(in srgb,#000 16%,transparent);display:flex;flex-direction:column;gap:2px;animation:vb-rise 120ms var(--vb-ease)}
.vb-menu-pop .vb-btn{width:100%;justify-content:flex-start;border-color:transparent;background:transparent;text-align:left}
.vb-menu-pop .vb-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.vb-menu-pop .vb-btn.danger{color:var(--dsw-alias-state-error-primary)}
.vb-open{position:relative;flex:none;box-sizing:border-box;width:30px;height:30px;border-radius:8px}
.vb-open-dot{position:absolute;right:-2px;bottom:-2px;width:8px;height:8px;border-radius:50%;border:2px solid var(--dsw-alias-bg-layer-1);background:var(--dsw-alias-state-idle-primary);box-sizing:content-box}
.vb-open-dot.ok{background:var(--dsw-alias-state-success-primary)}
.vb-open-dot.warn{background:var(--dsw-alias-state-warn-primary)}
.vb-open-dot.error{background:var(--dsw-alias-state-error-primary)}
.vb-open-dot.breathing{animation:vb-dot-breathe 1.4s ease-in-out infinite}
@keyframes vb-dot-breathe{0%,100%{opacity:1;box-shadow:0 0 0 0 color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,transparent)}50%{opacity:.55;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 0%,transparent)}}
.vb-empty-card{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px;color:var(--dsw-alias-label-secondary);font-size:12px}
.vb-attention-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.vb-conflict{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 5%,var(--dsw-alias-bg-layer-1));animation:vb-rise 160ms var(--vb-ease)}
.vb-conflict .vb-strong{color:var(--dsw-alias-state-error-primary)}
.vb-agent-list{display:flex;flex-direction:column}
.vb-task-list{gap:10px}
.vb-task,.vb-task-meter{container-type:inline-size}
.vb-clock{display:grid;grid-template-columns:auto 1fr auto 1fr auto;align-items:center;gap:3px;white-space:nowrap;font:11px/1.5 ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums}
.vb-clock time:last-child{text-align:right}
@container (max-width: 390px){.vb-clock time span{display:block}}
@container (max-width: 280px){.vb-clock{font-size:10px;gap:1px}}
.vb-clock i{border-top:1px dashed var(--dsw-alias-border-l1)}
.vb-clock b{display:inline-block;min-width:6ch;text-align:center;font-weight:inherit}
.vb-task-session{margin-left:auto;min-width:0;max-width:100%;flex:0 1 auto;cursor:pointer;color:inherit;font:inherit;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:3px 9px}
.vb-task-session:hover{border-color:var(--dsw-alias-brand-primary)}
.vb-task-next{margin-left:auto;white-space:nowrap;font-variant-numeric:tabular-nums}
.vb-btn.vb-trash{padding:4px 6px;line-height:0}
.vb-task-meter{min-width:0;font-variant-numeric:tabular-nums}
.vb-task-meter [data-sim]{--vb-bar:#62b6f5}
.vb-task-meter [data-sim="pending"]{--vb-bar:black}
.vb-task-meter [data-sim="failed"]{--vb-bar:var(--dsw-alias-state-error-primary)}
.vb-task-meter [data-sim="finished"]{--vb-bar:var(--dsw-alias-state-success-primary)}
.vb-sim-bar,.vb-sim-strip{display:flex;margin:3px 0;height:8px;overflow:hidden;border-radius:4px;box-shadow:0 0 0 1px var(--dsw-alias-border-l1)}
.vb-sim-strip{gap:2px;height:6px}
.vb-sim-strip>span{flex:1;background:var(--vb-bar)}
.vb-sim-bar{position:relative;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 16%,transparent)}
.vb-sim-bar progress{appearance:none;display:block;width:100%;height:100%;border:0;background:transparent}
.vb-sim-bar progress::-webkit-progress-bar{background:transparent}
.vb-sim-bar progress::-webkit-progress-value{background:var(--vb-bar)}
.vb-sim-bar progress::-moz-progress-bar{background:var(--vb-bar)}
.vb-sim-bar progress:indeterminate{opacity:0}
.vb-sim-bar[data-fill="solid"]{background:var(--vb-bar)}
.vb-sim-bar[data-fill="progress"]:has(progress[value="0"]){box-shadow:inset 2px 0 var(--vb-bar),0 0 0 1px var(--dsw-alias-border-l1)}
.vb-sim-bounce{position:absolute;inset:0 auto 0 0;width:25%;background:var(--vb-bar);border-radius:inherit;animation:vb-sim-bounce 1s ease-in-out infinite alternate}
@keyframes vb-sim-bounce{from{transform:translateX(0)}to{transform:translateX(300%)}}
@media(prefers-reduced-motion:reduce){.vb-sim-bounce{animation:none;transform:translateX(150%)}}
.vb-task{display:flex;flex-direction:column;gap:4px;min-width:0}
.vb-watch-preview{width:min(340px,78vw);max-width:100%;min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:5px;overflow-wrap:anywhere;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-primary)}
.vb-watch-preview .vb-clock{margin-top:8px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 8px;white-space:normal;font:inherit}
.vb-watch-preview .vb-clock time,.vb-watch-preview .vb-clock b{font:12px/1.45 ui-monospace,Consolas,monospace;text-align:right;color:var(--dsw-alias-label-primary)}
.vb-watch-preview .vb-clock time span{display:inline}
.vb-environment-host{margin-inline-start:6px;color:var(--dsw-alias-label-tertiary)}
.vb-task:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent)}
.vb-task+.vb-task{border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
.vb-task-brief{margin:0;padding:8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:11px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow:auto;max-height:240px}
.vb-storage-link{color:var(--dsw-alias-brand-primary);font-size:12px;text-decoration:none;cursor:pointer}
.vb-server-group{display:flex;flex-direction:column;gap:8px;min-width:0}
.vb-server-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);min-width:0}
.vb-server-glyph{color:var(--dsw-alias-label-secondary);font-size:12px;flex:none;width:16px;text-align:center}
.vb-group-body{display:flex;flex-direction:column;gap:8px;margin-left:6px;padding-left:10px;border-left:2px solid color-mix(in srgb,var(--dsw-alias-border-l1) 70%,transparent);min-width:0}
.vb-instance-list{display:flex;flex-direction:column;gap:4px;min-width:0}
.vb-instance-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:5px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);min-width:0}
.vb-instance-row.match{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 5%,transparent)}
.vb-instance-row.selected{box-shadow:0 0 0 1px var(--dsw-alias-brand-primary)}
.vb-chip.ok{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.vb-detected{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,transparent)}
.vb-draft-discovery{background:var(--dsw-alias-bg-layer-2)}
.vb-settings .vb-server-head{padding:10px 12px}
.vb-settings .vb-group-body{gap:10px}
@media (prefers-reduced-motion:reduce){.vb-root *,.vb-root *::before,.vb-root *::after{animation:none!important;transition:none!important}}
@media (max-width:520px){.vb-grid{grid-template-columns:1fr}.vb-settings{padding:20px 16px 40px}.vb-page-header{flex-direction:column;align-items:stretch}}
`

    function bridgeGlobal() {
      try {
        return globalThis.__DSH_VIRTUOSO_BRIDGE__
      } catch {
        return undefined
      }
    }

    const session = { base: undefined, token: undefined, resolving: undefined, lastError: undefined }

    function configuredBase() {
      return bridgeGlobal()?.basePath || BASE_PATH
    }

    function candidateBases() {
      const global = bridgeGlobal()
      const bases = []
      const add = (value) => {
        if (!value) return
        const text = String(value).replace(/\/+$/, '')
        if (text && !bases.includes(text)) bases.push(text)
      }
      if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
        add(`${location.origin}${global?.basePath || BASE_PATH}`)
      }
      if (global?.origin) add(`${String(global.origin).replace(/\/+$/, '')}${global.basePath || BASE_PATH}`)
      add(configuredBase())
      if (String(configuredBase()).startsWith('/')) add(String(configuredBase()).slice(1))
      return bases
    }

    function fetchSignal(ms) {
      try {
        return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined
      } catch {
        return undefined
      }
    }

    // `/state` is polled every 5 s, so plain requests keep the short budget that
    // keeps the panel feeling live. Action POSTs are different: the server runs
    // real work (deploy, install, instance discovery, runtime start) that can
    // take minutes, and aborting the browser side does not stop it — it only
    // throws away the result the user needs (e.g. the deploy setup path/load
    // line). Actions therefore get their own, generous budget.
    const DEFAULT_REQUEST_TIMEOUT_MS = 12_000
    const DEFAULT_ACTION_TIMEOUT_MS = 30_000
    // Server-side budgets these must exceed: deploy process 240 s, instance
    // discovery 60 s + overhead, setup install/update 15 min.
    const ACTION_TIMEOUT_MS = {
      'connection.deploy': 300_000,
      'connection.save': 300_000,
      'connection.delete': 120_000,
      'connection.detect_shell': 120_000,
      'connection.instances': 120_000,
      'connection.test': 150_000,
      'setup.install': 960_000,
      'setup.update': 960_000,
      'setup.diagnose': 300_000,
      'runtime.start': 300_000,
      'runtime.restart': 300_000,
      'runtime.stop': 120_000,
      'runtime.trust_host': 120_000,
      'orphan.stop': 120_000,
      'script.run': 180_000,
    }

    function actionTimeoutMs(action) {
      return ACTION_TIMEOUT_MS[action] || DEFAULT_ACTION_TIMEOUT_MS
    }

    function isTimeoutError(error) {
      if (!error) return false
      const name = String(error.name || '')
      if (name === 'TimeoutError' || name === 'AbortError') return true
      return /timed out|aborted/i.test(String(error.message || ''))
    }

    function timeoutFailure(path, timeoutMs, action) {
      const seconds = Math.round(timeoutMs / 1000)
      const failure = new Error(
        action
          ? `${action} did not answer within ${seconds}s; the server operation may still be running — refresh the status to see its result.`
          : `${path} did not answer within ${seconds}s; refresh to check the current state.`,
      )
      failure.timeout = true
      failure.timeoutMs = timeoutMs
      if (action) failure.action = action
      return failure
    }

    async function bootstrapAt(base) {
      const response = await fetch(`${base}/bootstrap`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: fetchSignal(8_000),
      })
      if (!response.ok) return undefined
      let data
      try {
        data = await response.json()
      } catch {
        return undefined
      }
      return data?.ok ? data : undefined
    }

    async function ensureSession(force = false) {
      const global = bridgeGlobal()
      const globalToken = global?.token
      if (session.token && globalToken && session.token !== globalToken) {
        session.base = undefined
        session.token = undefined
      }
      if (!force && session.base && session.token) return session
      if (session.resolving) return session.resolving
      session.resolving = (async () => {
        const problems = []
        for (const base of candidateBases()) {
          try {
            const data = await bootstrapAt(base)
            if (data) {
              session.base = base
              session.token = data.token || bridgeGlobal()?.token
              session.lastError = undefined
              return session
            }
            problems.push(`${base} → no bootstrap`)
          } catch (error) {
            problems.push(`${base} → ${error?.message || error}`)
          }
        }
        const fallbackGlobal = bridgeGlobal()
        session.base =
          session.base ||
          (fallbackGlobal?.origin ? `${String(fallbackGlobal.origin).replace(/\/+$/, '')}${fallbackGlobal.basePath || BASE_PATH}` : configuredBase())
        session.token = session.token || fallbackGlobal?.token
        session.lastError = problems.slice(0, 3).join('; ') || 'no dashboard endpoint answered'
        return session
      })().finally(() => {
        session.resolving = undefined
      })
      return session.resolving
    }

    async function rawRequest(base, token, path, options) {
      const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_REQUEST_TIMEOUT_MS
      const action = options.body?.action
      const headers = { accept: 'application/json', ...(options.headers || {}) }
      if (options.body !== undefined) headers['content-type'] = 'application/json'
      if (token) headers['x-vb-token'] = token
      const url = new URL(`${base}${path}`, typeof location !== 'undefined' ? location.href : undefined)
      if (token) url.searchParams.set('token', token)
      let response
      try {
        response = await fetch(url.toString(), {
          method: options.method || 'GET',
          headers,
          credentials: 'same-origin',
          cache: 'no-store',
          signal: fetchSignal(timeoutMs),
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        })
      } catch (error) {
        // Chrome reports an AbortSignal.timeout() abort as `signal timed out`;
        // that string is meaningless to the user and hides the fact that the
        // server side may have finished the work. Replace it with an actionable
        // failure carrying `timeout: true` so callers never retry it.
        if (isTimeoutError(error)) throw timeoutFailure(path, timeoutMs, action)
        throw error
      }
      let data
      try {
        data = await response.json()
      } catch (error) {
        // The abort signal also cancels an in-flight body read.
        if (isTimeoutError(error)) throw timeoutFailure(path, timeoutMs, action)
        const failure = new Error(`HTTP ${response.status} from ${url.pathname}`)
        failure.status = response.status
        throw failure
      }
      if (!response.ok || data?.ok === false) {
        const failure = new Error(data?.error?.message || `HTTP ${response.status}`)
        failure.status = response.status
        failure.code = data?.error?.code
        throw failure
      }
      return data
    }

    async function request(path, options = {}) {
      let lastError
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const current = await ensureSession(attempt > 0)
        try {
          return await rawRequest(current.base, current.token, path, options)
        } catch (error) {
          lastError = error
          // A timeout is not a stale-session signal: the action may still be
          // running on the server, so re-running it would duplicate the work.
          // Surface it immediately instead of entering the bootstrap retry.
          if (error?.timeout === true) throw error
          const status = error?.status
          const networkFailure =
            error instanceof TypeError ||
            /failed to fetch|networkerror|load failed|fetch/i.test(String(error?.message || ''))
          if (status === 403 || status === 404 || networkFailure) {
            session.token = undefined
            session.base = undefined
            continue
          }
          throw error
        }
      }
      const page = typeof location !== 'undefined' ? location.href : '(no location)'
      const tried = candidateBases().join(', ')
      throw new Error(
        `${lastError?.message || 'dashboard request failed'} [page ${page}; tried ${tried}; ${session.lastError || 'no bootstrap'}]`,
      )
    }

    function formatBytes(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value <= 0) return '0 B'
      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      let size = value
      let unit = 0
      while (size >= 1024 && unit < units.length - 1) {
        size /= 1024
        unit += 1
      }
      return `${size >= 10 || unit === 0 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`
    }

    function relativeTime(value) {
      if (!value) return '—'
      const seconds = Math.max(0, Math.round((Date.now() - Number(value)) / 1000))
      try {
        const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
        if (seconds < 5) return formatter.format(0, 'second')
        if (seconds < 60) return formatter.format(-seconds, 'second')
        const minutes = Math.floor(seconds / 60)
        if (minutes < 60) return formatter.format(-minutes, 'minute')
        const hours = Math.floor(minutes / 60)
        if (hours < 24) return formatter.format(-hours, 'hour')
        return formatter.format(-Math.floor(hours / 24), 'day')
      } catch {
        if (seconds < 5) return 'just now'
        if (seconds < 60) return `${seconds}s ago`
        const minutes = Math.floor(seconds / 60)
        if (minutes < 60) return `${minutes}m ago`
        const hours = Math.floor(minutes / 60)
        if (hours < 24) return `${hours}h ago`
        return `${Math.floor(hours / 24)}d ago`
      }
    }

    /** A future instant, so a scheduled sample reads "in 30 seconds" and not "now". */
    function relativeTimeUntil(value) {
      const target = Number(value)
      if (!Number.isFinite(target) || target <= 0) return '—'
      const seconds = Math.round((target - Date.now()) / 1000)
      const magnitude = Math.abs(seconds)
      try {
        const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
        if (magnitude < 5) return formatter.format(0, 'second')
        if (magnitude < 60) return formatter.format(seconds, 'second')
        const minutes = Math.round(seconds / 60)
        if (Math.abs(minutes) < 60) return formatter.format(minutes, 'minute')
        const hours = Math.round(minutes / 60)
        if (Math.abs(hours) < 24) return formatter.format(hours, 'hour')
        return formatter.format(Math.round(hours / 24), 'day')
      } catch {
        if (magnitude < 5) return 'now'
        const unit = magnitude < 60 ? `${magnitude}s` : magnitude < 3600 ? `${Math.round(magnitude / 60)}m` : `${Math.round(magnitude / 3600)}h`
        return seconds > 0 ? `in ${unit}` : `${unit} ago`
      }
    }

    function shortId(value) {
      const text = String(value || '')
      if (text.length <= 10) return text
      return `${text.slice(0, 6)}…${text.slice(-4)}`
    }

    const SCRIPT_TOOL = 'virtuoso_bridge_script'
    const API_TOOL = 'virtuoso_bridge_api'

    const BRIDGE_GLYPH_PATH =
      'M1 5.39L7.57 5.39L14.68 42.61L8.11 42.61ZM20.02 5.39L26.59 5.39L14.68 42.61L8.11 42.61ZM29.33 5.39L35.9 5.39L23.99 42.61L17.42 42.61ZM29.33 5.39L38.36 5.39C44.71 5.39 48.36 10.05 46.52 15.79C44.69 21.53 38.05 26.19 31.7 26.19L22.67 26.19ZM24.6 20.17L36.91 20.17C43.72 20.17 47.62 25.19 45.64 31.39C43.66 37.59 36.53 42.61 29.73 42.61L17.42 42.61ZM33.97 11.41L31.17 20.17L33.63 20.17C36.35 20.17 39.18 18.21 39.96 15.79C40.73 13.37 39.15 11.41 36.43 11.41ZM29.24 26.19L25.91 36.59L31.66 36.59C34.83 36.59 38.15 34.26 39.07 31.39C39.99 28.52 38.16 26.19 34.99 26.19Z'

    function BridgeGlyph(props) {
      const size = Number(props?.size) || 14
      return h(
        'svg',
        {
          className: props?.className,
          width: size,
          height: size,
          viewBox: '0 0 48 48',
          fill: 'currentColor',
          role: 'img',
          'aria-label': 'Virtuoso Bridge',
        },
        h('path', { d: BRIDGE_GLYPH_PATH }),
      )
    }

    const SCRIPT_CSS = `
.vb-script-card{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);margin:4px 0;overflow:hidden;min-width:0}
.vb-script-header{display:flex;align-items:center;gap:8px;min-width:0;padding:6px 8px;cursor:pointer;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}
.vb-script-header:hover{background:var(--dsw-alias-bg-layer-2)}
.vb-script-header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.vb-script-glyph{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:600 9px/1 ui-monospace,SFMono-Regular,Consolas,monospace;flex:none}
.vb-script-glyph svg{display:block;width:14px;height:14px}
.vb-script-title{flex:1 1 auto;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.vb-script-state{color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap;flex:none}
.vb-script-state[data-state="error"],.vb-script-state[data-state="stopped"]{color:var(--dsw-alias-state-error-primary)}
.vb-script-chevron{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:10px;flex:none}
.vb-script-body{border-top:1px solid var(--dsw-alias-border-l1);padding:8px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1)}
.vb-script-label{color:var(--dsw-alias-label-secondary);font-size:10px;letter-spacing:.04em;text-transform:uppercase;margin-bottom:4px}
.vb-script-code{margin:0;padding:8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:11px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre;overflow:auto;max-height:360px;tab-size:2}
.vb-script-code[data-state="error"]{color:var(--dsw-alias-state-error-primary)}
.vb-script-empty{color:var(--dsw-alias-label-secondary);font-size:11px}
.vb-script-inspect{align-self:flex-start;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
`

    function toolCallArgs(block) {
      const raw = block?.call?.argsRaw ?? block?.argsRaw ?? ''
      let parsed = {}
      try {
        parsed = JSON.parse(raw)
      } catch {
        parsed = {}
      }
      if (typeof block?.args?.text === 'function') {
        for (const key of ['description', 'code', 'path']) {
          if (typeof parsed?.[key] === 'string' && parsed[key] !== '') continue
          const value = block.args.text(key)
          if (typeof value === 'string' && value !== '') parsed[key] = value
        }
      }
      return parsed && typeof parsed === 'object' ? parsed : {}
    }

    function scriptResultText(block) {
      if (!block || !('kind' in block)) return ''
      const parts = []
      for (const item of block.content ?? []) {
        if (item?.type === 'text') parts.push(String(item.text ?? ''))
        else parts.push(JSON.stringify(item, null, 2))
      }
      if (!parts.length && block.error) parts.push(`${block.error.name ?? 'Error'}: ${block.error.code ?? block.error.message ?? ''}`)
      return parts.join('\n').trim()
    }

    function CodeToolCard(props) {
      const { block, useDisclosure, inspect } = props
      const fallback = {
        'script.title': 'Script',
        'script.code': 'Code',
        'script.result': 'Result',
        'script.running': 'Running...',
        'script.failed': 'Failed',
        'script.stopped': 'Stopped',
        'script.noResult': 'No result',
        'script.inspect': 'Inspect call',
      }
      const tr = typeof props.tr === 'function' ? props.tr : (key) => (typeof props.t === 'function' ? props.t(key) : fallback[key] ?? key)
      const { expanded, toggle } = props.useDisclosure()
      const done = Boolean(block && 'kind' in block)
      const state = done
        ? block.error?.code === 'interrupted'
          ? 'stopped'
          : block.isError
            ? 'error'
            : 'ok'
        : block?.phase === 'preparing'
          ? 'preparing'
          : 'running'
      const args = toolCallArgs(block)
      const code = typeof props.code === 'string' ? props.code : typeof args.code === 'string' ? args.code : args.path ? `# script: ${args.path}` : ''
      const result = typeof props.result === 'string' ? props.result : done ? scriptResultText(block) : ''
      const description = String(args.description ?? '').split(/\r?\n/)[0].trim()
      const type = tr('script.title')
      const title = props.title || (description ? `${type}: ${description}` : type)
      const stateLabel = state === 'error' ? tr('script.failed') : state === 'stopped' ? tr('script.stopped') : state === 'running' || state === 'preparing' ? tr('script.running') : ''
      const open = expanded
      const onKeyDown = (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        toggle()
      }
      return h(
        'div',
        { className: 'vb-script-card' },
        h(
          'div',
          {
            className: 'vb-script-header',
            role: 'button',
            tabIndex: 0,
            'aria-expanded': open,
            onClick: toggle,
            onKeyDown,
          },
          h('span', { className: 'vb-script-glyph' }, h(BridgeGlyph, { size: 14 })),
          h('span', { className: 'vb-script-title', title }, title),
          stateLabel ? h('span', { className: 'vb-script-state', 'data-state': state }, stateLabel) : null,
          h('span', { className: 'vb-script-chevron', 'aria-hidden': true }, open ? '\u25BE' : '\u25B8'),
        ),
        open
          ? h(
              'div',
              { className: 'vb-script-body' },
              code
                ? h(
                    'div',
                    null,
                    h('div', { className: 'vb-script-label' }, props.codeLabel),
                    h('pre', { className: 'vb-script-code' }, h('code', null, code)),
                  )
                : null,
              done
                ? h(
                    'div',
                    null,
                    h('div', { className: 'vb-script-label' }, props.resultLabel),
                    result
                      ? h('pre', { className: 'vb-script-code', 'data-state': state === 'ok' ? undefined : state }, h('code', null, result))
                      : h('div', { className: 'vb-script-empty' }, props.emptyLabel),
                  )
                : h('div', { className: 'vb-script-empty' }, props.runningLabel),
              inspect
                ? h('button', { type: 'button', className: 'vb-script-inspect', onClick: inspect }, props.inspectLabel)
                : null,
            )
          : null,
      )
    }

    function toolCallState(block) {
      if (!block || !('kind' in block)) return block?.phase === 'preparing' ? 'preparing' : 'running'
      if (block.error?.code === 'interrupted') return 'stopped'
      return block.isError ? 'error' : 'ok'
    }

    function toolCallLabels(props, fallback) {
      return (key) => (typeof props.t === 'function' ? props.t(key) : fallback[key] ?? key)
    }

    function toolCallStateLabel(state, tr) {
      if (state === 'error') return tr('script.failed')
      if (state === 'stopped') return tr('script.stopped')
      if (state === 'running' || state === 'preparing') return tr('script.running')
      return ''
    }

    function ScriptToolView(props) {
      const { block, useDisclosure, inspect } = props
      const tr = toolCallLabels(props, {
        'script.title': 'Script',
        'script.code': 'Code',
        'script.result': 'Result',
        'script.running': 'Running...',
        'script.failed': 'Failed',
        'script.stopped': 'Stopped',
        'script.noResult': 'No result',
        'script.inspect': 'Inspect call',
      })
      const done = Boolean(block && 'kind' in block)
      const state = toolCallState(block)
      const args = toolCallArgs(block)
      const code = typeof args.code === 'string' ? args.code : args.path ? `# script: ${args.path}` : ''
      const description = String(args.description ?? '').split(/\r?\n/)[0].trim()
      const type = tr('script.title')
      const title = description ? `${type}: ${description}` : type
      return h(CodeToolCard, {
        block,
        useDisclosure,
        inspect,
        tr,
        title,
        codeLabel: tr('script.code'),
        code,
        resultLabel: tr('script.result'),
        result: done ? scriptResultText(block) : '',
        emptyLabel: tr('script.noResult'),
        runningLabel: tr('script.running'),
        inspectLabel: tr('script.inspect'),
      })
    }

    /**
     * A SKILL `execute_skill` call carries code, exactly like a script run's
     * Python source, so both tools share one code card.
     */
    function apiArgsCode(args, tr) {
      const action = String(args.action ?? '').trim()
      const method = String(args.method ?? '').trim()
      if (action === 'call' && method === 'execute_skill') {
        const source = Array.isArray(args.args) ? args.args.find((item) => typeof item === 'string') : undefined
        return { label: tr('api.skill'), code: typeof source === 'string' ? source : '' }
      }
      const shown = {}
      for (const key of ['target', 'method', 'args', 'kwargs', 'depth', 'timeoutSec', 'connection', 'runtime']) {
        const value = args[key]
        if (value === undefined || value === null || value === '') continue
        if (Array.isArray(value) && value.length === 0) continue
        if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue
        shown[key] = value
      }
      return { label: tr('api.arguments'), code: Object.keys(shown).length ? JSON.stringify(shown, null, 2) : '' }
    }

    function ApiToolView(props) {
      const { block, useDisclosure, inspect } = props
      const tr = toolCallLabels(props, {
        'api.title': 'Bridge call',
        'api.skill': 'SKILL code',
        'api.arguments': 'Arguments',
        'script.result': 'Result',
        'script.running': 'Running...',
        'script.failed': 'Failed',
        'script.stopped': 'Stopped',
        'script.noResult': 'No result',
        'script.inspect': 'Inspect call',
      })
      const done = Boolean(block && 'kind' in block)
      const state = toolCallState(block)
      const args = toolCallArgs(block)
      const action = String(args.action ?? '').trim()
      const method = String(args.method ?? '').trim()
      const target = String(args.target ?? '').trim()
      const description = String(args.description ?? '').split(/\r?\n/)[0].trim()
      const detail =
        action === 'call'
          ? [method, target].filter(Boolean).join(' · ')
          : [action, method, target].filter(Boolean).join(' · ')
      const type = tr('api.title')
      const title = description ? `${type}: ${description}` : detail ? `${type}: ${detail}` : type
      const code = apiArgsCode(args, tr)
      return h(CodeToolCard, {
        block,
        useDisclosure,
        inspect,
        tr,
        title,
        codeLabel: code.label,
        code: code.code,
        resultLabel: tr('script.result'),
        result: done ? scriptResultText(block) : '',
        emptyLabel: tr('script.noResult'),
        runningLabel: tr('script.running'),
        inspectLabel: tr('script.inspect'),
      })
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      // The plugin stylesheet lives in document.head, injected once. It used
      // to travel as a <style> element inside the sidebar tab and the settings
      // page, so the composer opener — which renders without either panel —
      // fell back to the browser's default button styling.
      ctx.effect(() => {
        if (typeof document === 'undefined') return
        const styleId = '@nekomona/dsh-virtuoso-bridge/client.css'
        if (document.querySelector(`style[data-plugin-css="${styleId}"]`)) return
        const style = document.createElement('style')
        style.dataset.plugin = '@nekomona/dsh-virtuoso-bridge'
        style.dataset.pluginCss = styleId
        style.textContent = CSS
        document.head.appendChild(style)
        return () => style.remove()
      }, 'virtuoso-bridge: styles')

      function label(key) {
        const value = t(key)
        return value && value !== key ? value : key
      }

      /**
       * A browser half reloads from disk, but the Host plugin is loaded once per
       * DSH process. After an update, the old Host answers draft discovery with
       * "unknown connection [object Object]" and lacks the select action; name
       * the real remedy (restart DSH) instead of showing that mismatch.
       */
      function instanceErrorHint(message) {
        const text = String(message || '')
        if (/unknown connection \[object Object\]|unknown dashboard action connection\.select_instance/i.test(text)) {
          return label('instances.hostStale')
        }
        if (/python3?: eval|syntax error near unexpected token|not a normal interpreter/i.test(text)) {
          return label('instances.badRemotePython')
        }
        return text
      }

      function stateLabel(state) {
        return label(`state.${state}`)
      }

      function daemonLabel(daemon) {
        if (!daemon) return label('daemon.unknown')
        if (daemon.state === 'ready') return label('daemon.ready')
        if (daemon.state === 'no-response') return label('daemon.noResponse')
        if (daemon.state === 'auth-failed') return label('daemon.authFailed')
        if (daemon.state === 'unreachable') return label('daemon.unreachable')
        return label('daemon.unknown')
      }

      /**
       * Upstream reports a matching daemon build as "daemon build: <id>" — a
       * compatibility confirmation, not a warning. Only the mismatch form
       * carries reload guidance worth an orange hint, so a matching build is
       * kept for the details block instead of the panel warning slot.
       */
      const DAEMON_BUILD_MATCH = /^daemon build:\s*\S+$/i
      function daemonCompatibility(value) {
        const text = String(value ?? '').trim()
        if (!text) return { build: '', warning: '' }
        return DAEMON_BUILD_MATCH.test(text) ? { build: text, warning: '' } : { build: '', warning: text }
      }

      function Pill(props) {
        return h('span', { className: `vb-pill ${props.state || ''}` }, props.children || stateLabel(props.state))
      }

      function Button(props) {
        return h(
          'button',
          {
            type: 'button',
            className: `vb-btn${props.tone ? ` ${props.tone}` : ''}`,
            disabled: props.disabled,
            title: props.title,
            onClick: props.onClick,
          },
          props.children,
        )
      }

      function Section(props) {
        const [open, setOpen] = React.useState(props.defaultOpen !== false)
        React.useEffect(() => {
          if (props.defaultOpen !== undefined) setOpen(Boolean(props.defaultOpen))
        }, [props.defaultOpen])
        React.useEffect(() => {
          if (props.reveal) setOpen(true)
        }, [props.reveal, setOpen])
        return h(
          'section',
          { className: `vb-section${props.className ? ` ${props.className}` : ''}` },
          h(
            'div',
            { className: 'vb-section-head' },
            h(
              'button',
              {
                type: 'button',
                className: 'vb-section-fold',
                'aria-expanded': open,
                onClick: () => setOpen((value) => !value),
              },
              h('span', { className: 'vb-chevron', 'aria-hidden': true }),
              h('span', { className: 'vb-section-title' }, props.title),
              props.count !== undefined ? h('span', { className: 'vb-count' }, String(props.count)) : null,
            ),
            (open || props.alwaysShowActions) && props.actions ? props.actions : null,
          ),
          open ? h('div', { className: 'vb-section-body' }, props.children) : null,
        )
      }

      // -- shared state channel ---------------------------------------------
      // Every panel that shows bridge state used to own a `/events` stream and
      // a 5 s `/state` poll. There are three mount points (right-sidebar tab,
      // settings page, composer opener), so the page could hold three
      // never-ending HTTP/1.1 responses, and a browser allows only six per
      // origin. Once the pool was full, a `/state` fetch waited in the queue
      // until its 12 s AbortSignal fired and the panel reported "did not
      // answer within 12s" while the host was idle. One channel for the whole
      // page fixes that: a single stream, a single fallback poller, and a
      // panel remount (e.g. after an action completes) no longer churns either.
      const stateChannel = {
        state: null,
        watchedSessions: new Set(),
        error: '',
        live: false,
        subscribers: new Set(),
        refs: 0,
        source: undefined,
        pollTimer: undefined,
        reconnectTimer: undefined,
        reconnectDelay: 3_000,
        inFlight: false,
        stopped: false,
      }

      function publishState(patch) {
        // Index each dashboard snapshot once, not once per visible sidebar row.
        if ('state' in patch) {
          const ids = patch.state?.watchedSessionIds ?? (patch.state?.tasks || [])
            .filter(task => task.state === 'watching' && task.origin?.kind === 'dsh')
            .map(task => task.origin.sessionId).filter(Boolean)
          stateChannel.watchedSessions = new Set(ids.map(String))
        }
        Object.assign(stateChannel, patch)
        for (const notify of stateChannel.subscribers) {
          try {
            notify()
          } catch {
            // one subscriber must not break the channel
          }
        }
      }

      async function loadState(force = false) {
        if (stateChannel.stopped || stateChannel.inFlight) return
        // The stream already pushes every change; polling on top of it only
        // competes for the same origin connections.
        if (!force && stateChannel.live) return
        stateChannel.inFlight = true
        try {
          const data = await request('/state')
          if (!stateChannel.stopped) publishState({ state: data.state, error: '' })
        } catch (failure) {
          if (!stateChannel.stopped) publishState({ error: failure.message })
        } finally {
          stateChannel.inFlight = false
        }
      }

      function closeEventStream(retry = false) {
        const source = stateChannel.source
        stateChannel.source = undefined
        if (source) {
          try {
            source.close()
          } catch {
            // ignore
          }
        }
        clearTimeout(stateChannel.reconnectTimer)
        stateChannel.reconnectTimer = undefined
        if (!retry || stateChannel.stopped) return
        const delay = stateChannel.reconnectDelay
        stateChannel.reconnectDelay = Math.min(stateChannel.reconnectDelay * 2, 30_000)
        stateChannel.reconnectTimer = setTimeout(() => {
          stateChannel.reconnectTimer = undefined
          openEventStream()
        }, delay)
      }

      async function openEventStream() {
        if (stateChannel.stopped || stateChannel.source) return
        let current
        try {
          current = await ensureSession()
        } catch {
          publishState({ live: false })
          return
        }
        if (stateChannel.stopped || stateChannel.source) return
        const url = `${current.base}/events${current.token ? `?token=${encodeURIComponent(current.token)}` : ''}`
        const source = new EventSource(url)
        stateChannel.source = source
        source.onopen = () => {
          stateChannel.reconnectDelay = 3_000
          publishState({ live: true })
        }
        source.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data)
            if (payload?.type === 'state' && payload.state) {
              publishState({ state: payload.state, live: true, error: '' })
            }
          } catch {
            // ignore malformed frames
          }
        }
        source.onerror = () => {
          publishState({ live: false })
          // A transient drop reconnects on its own; a stream the browser closed
          // for good (e.g. 403/404 after a host restart) needs a fresh one.
          if (source.readyState === 2) closeEventStream(true)
        }
      }

      function startStateChannel() {
        if (stateChannel.source || stateChannel.pollTimer) return
        stateChannel.stopped = false
        openEventStream()
        loadState()
        stateChannel.pollTimer = setInterval(() => {
          if (stateChannel.live) return
          if (typeof document !== 'undefined' && document.hidden) return
          loadState()
        }, 5_000)
      }

      function stopStateChannel() {
        stateChannel.stopped = true
        clearInterval(stateChannel.pollTimer)
        stateChannel.pollTimer = undefined
        closeEventStream(false)
        stateChannel.state = null
        stateChannel.watchedSessions.clear()
        stateChannel.error = ''
        stateChannel.live = false
      }

      function subscribeBridgeState(notify) {
        stateChannel.stopped = false
        stateChannel.refs += 1
        stateChannel.subscribers.add(notify)
        startStateChannel()
        return () => {
          stateChannel.subscribers.delete(notify)
          stateChannel.refs -= 1
          if (stateChannel.refs <= 0) stopStateChannel()
        }
      }

      function useSessionWatch(sessionId) {
        return React.useSyncExternalStore(subscribeBridgeState,
          () => stateChannel.watchedSessions.has(String(sessionId)))
      }

      function watchIcon() {
        return h('span', {
          className: 'vb-session-watch', role: 'img',
          'aria-label': 'Virtuoso Bridge: ' + label('tasks.state.watching'),
        }, 'VB')
      }

      function SessionWatchBadge({ sessionId }) {
        return useSessionWatch(sessionId) ? watchIcon() : null
      }

      // DSH replaces trailing icons with action buttons on hover and focus.
      function SessionWatchAction({ sessionId }) {
        if (!useSessionWatch(sessionId)) return null
        return h('button', {
          type: 'button', className: 'vb-session-watch-action',
          'aria-label': label('runtime.title') + ': ' + label('section.tasks'),
          onClick: () => ctx.sidebarRight.openTab(KIND),
        }, watchIcon())
      }

      function useBridgeState() {
        const [, rerender] = React.useState(0)
        React.useEffect(() => subscribeBridgeState(() => rerender((value) => value + 1)), [])
        const reload = React.useCallback(() => {
          loadState(true)
          if (!stateChannel.source) openEventStream()
        }, [])
        return { state: stateChannel.state, error: stateChannel.error, live: stateChannel.live, reload }
      }

      function useAction(reload, agentId) {
        const [busy, setBusy] = React.useState('')
        const [error, setError] = React.useState('')
        const invoke = React.useCallback(
          async (action, payload, options = {}) => {
            setBusy(action)
            setError('')
            try {
              const data = await request('/action', {
                method: 'POST',
                body: { action, payload, agentId },
                // Long server actions must outlive their real runtime; a
                // caller may still override the budget explicitly.
                timeoutMs: Number.isFinite(options.timeoutMs) ? options.timeoutMs : actionTimeoutMs(action),
              })
              reload()
              return data.result
            } catch (failure) {
              if (options.onError?.(failure) !== true) setError(failure.timeout ? label('error.timeout') : failure.message)
              return undefined
            } finally {
              setBusy('')
            }
          },
          [reload, agentId],
        )
        return { busy, error, invoke, clearError: () => setError('') }
      }

      function ErrorBanner(props) {
        if (!props.message) return null
        return h(
          'div',
          { className: 'vb-banner' },
          h('span', { className: 'vb-grow' }, h('strong', null, `${label('error.title')}: `), props.message),
          props.onRetry ? h(Button, { onClick: props.onRetry }, label('retry')) : null,
        )
      }

      function RuntimeActions(props) {
        const { connection, runtime, busy, invoke, subInstanceId } = props
        const state = runtime?.state || 'stopped'
        const disabled = Boolean(busy)
        const start = () => invoke('runtime.start', { connection: connection.id, subInstance: subInstanceId, waitMs: 15000 })
        const stop = () => invoke('runtime.stop', { connection: connection.id, runtime: runtime?.id })
        const restart = () => invoke('runtime.restart', { connection: connection.id, subInstance: subInstanceId, waitMs: 15000 })
        const test = async () => {
          const result = await invoke('connection.test', {
            resetBroker: true,
            connection: connection.id,
            subInstance: subInstanceId,
            runtime: runtime?.id,
          })
          props.onTestResult?.(result)
        }
        if (state === 'needs-trust') {
          return h('div', { className: 'vb-actions' }, h(Button, { disabled, onClick: test }, label('test')))
        }
        return h(
          'div',
          { className: 'vb-actions' },
          ['stopped', 'error'].includes(state)
            ? h(Button, { tone: 'primary', disabled, onClick: start }, label('start'))
            : h(Button, { disabled, onClick: stop }, label('stop')),
          h(
            'details',
            { className: 'vb-menu' },
            h('summary', { 'aria-label': label('more') }, '⋯'),
            h(
              'div',
              { className: 'vb-menu-pop' },
              ['running', 'waiting'].includes(state) ? h(Button, { disabled, onClick: restart }, label('restart')) : null,
              h(Button, { disabled, onClick: test }, label('test')),
            ),
          ),
        )
      }

      function HostKeyPrompt(props) {
        const { connection, pending, busy, invoke, subInstanceId } = props
        if (!pending) return null
        const trust = async (fingerprint) => {
          const result = await invoke('runtime.trust_host', { connection: connection.id, fingerprint, subInstance: subInstanceId })
          if (result?.trust?.trusted === false) return
          await invoke('runtime.start', { connection: connection.id, subInstance: subInstanceId, waitMs: 15000 })
        }
        const conflicts = pending.conflicts ?? []
        const unknown = pending.unknown ?? []
        return h(
          'div',
          { className: 'vb-warn' },
          h('div', { className: 'vb-strong' }, label('conn.hostKey')),
          h('div', null, conflicts.length ? label('conn.hostKeyChanged') : label('conn.hostKeyUnknown')),
          conflicts.length
            ? conflicts.map((conflict) =>
                h(
                  'div',
                  { className: 'vb-error', key: conflict.incoming?.fingerprint },
                  `${conflict.incoming?.type || ''} ${conflict.incoming?.fingerprint || ''} — known: ${(conflict.existing || []).map((item) => item.fingerprint).join(', ')}`,
                ),
              )
            : null,
          unknown.map((entry) =>
            h(
              'div',
              { className: 'vb-row vb-between vb-wrap', key: entry.fingerprint },
              h('span', { className: 'vb-mono' }, `${entry.type} ${entry.fingerprint}`),
              h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: () => trust(entry.fingerprint) }, label('conn.trust')),
            ),
          ),
          h('div', { className: 'vb-muted' }, label('conn.trustHint')),
        )
      }

      function ConnectionCard(props) {
        const { connection, runtime, busy, invoke, subInstanceId, agentLabel } = props
        const state = runtime?.state || 'stopped'
        const agents = runtime?.agents || []
        const [testInfo, setTestInfo] = React.useState(null)
        const [instances, setInstances] = React.useState(null)
        const [instanceBusy, setInstanceBusy] = React.useState(false)
        const [instancesOpen, setInstancesOpen] = React.useState(false)
        const autoDiscoveryKey = React.useRef('')
        const discoverInstances = async (options = {}) => {
          if (!connection.autoSessions) return
          setInstancesOpen(true)
          setInstanceBusy(true)
          try {
            const result = await invoke(
              'connection.instances',
              {
                connection: connection.id,
                subInstance: subInstanceId,
                allWorkDirs: options.allWorkDirs === true,
                timeoutSec: 25,
              },
              {
                onError: (failure) => {
                  setInstances({
                    ok: false,
                    error: instanceErrorHint(failure.message),
                    instances: [],
                    allWorkDirs: options.allWorkDirs === true,
                    scannedAt: Date.now(),
                  })
                  return true
                },
              },
            )
            if (result) setInstances({ ...result, scannedAt: Date.now() })
          } finally {
            setInstanceBusy(false)
          }
        }
        const chooseInstance = async (row) => {
          const result = await invoke(
            'connection.select_instance',
            {
              connection: connection.id,
              subInstance: subInstanceId,
              port: row.port,
              workDir: row.work_dir,
              waitMs: 250,
            },
            {
              timeoutMs: 120_000,
              onError: (failure) => {
                setInstances((current) => ({ ...(current ?? {}), error: instanceErrorHint(failure.message) }))
                return true
              },
            },
          )
          if (result) setInstances((current) => ({ ...(current ?? {}), selected: row }))
        }
        React.useEffect(() => {
          if (!connection.autoSessions) return
          if (runtime?.state !== 'error') {
            // A recovered runtime must open the chooser again if it fails the
            // same way later.
            if (['running', 'waiting', 'stopped'].includes(runtime?.state)) autoDiscoveryKey.current = ''
            return
          }
          const message = String(runtime.error || '')
          // Ambiguous automatic-session discovery is the one start failure the
          // user can resolve here; open the chooser with every instance visible.
          if (!/automatic-session discovery found/i.test(message)) return
          if (autoDiscoveryKey.current === message) return
          autoDiscoveryKey.current = message
          discoverInstances({ allWorkDirs: true })
        }, [runtime?.state, runtime?.error, connection.id])
        const pending = runtime?.pendingHostKey ?? testInfo?.pendingHostKey
        const daemon = runtime?.daemon ?? connection.daemon
        const broker = runtime?.commandBroker ?? connection.commandBroker
        const daemonReady = daemon?.state === 'ready' || runtime?.health?.daemonResponsive === true
        const compatibility = daemonCompatibility(runtime?.daemonCompatibility)
        const dialogBlocked = runtime?.dialog?.status === 'blocked'
        const dialogTitle = runtime?.dialog?.dialogs?.map((item) => item.title).filter(Boolean).join(', ')
        const dialogIndeterminate = runtime?.dialog && runtime.dialog.status !== 'clear' && !dialogBlocked
        const [dismissedHint, setDismissedHint] = React.useState(null)
        const hintKey = JSON.stringify([connection.id, subInstanceId, runtime?.startedAt, runtime?.setupHint])
        const showSetupHint =
          dismissedHint !== hintKey &&
          Boolean(runtime?.setupHint) &&
          !daemonReady &&
          !runtime?.wasReady &&
          !dialogBlocked &&
          !dialogIndeterminate &&
          ['waiting', 'starting', 'connecting', 'error'].includes(runtime?.state)
        return h(
          'div',
          { className: 'vb-card' },
          h(
            'div',
            { className: 'vb-row vb-between vb-wrap' },
            h(
              'div',
              { className: 'vb-row vb-grow' },
              h('span', { className: `vb-dot ${state}` }),
              h('span', { className: 'vb-strong vb-ellipsis' }, connection.name),
              h('span', { className: 'vb-muted' }, stateLabel(state)),
              connection.autoSessions ? h('span', { className: 'vb-chip' }, label('conn.autoBadge')) : null,
            ),
            h(RuntimeActions, { connection, runtime, busy, invoke, subInstanceId, onTestResult: setTestInfo }),
          ),
          h(
            'div',
            { className: 'vb-mono vb-muted vb-ellipsis' },
            `${connection.user ? `${connection.user}@` : ''}${connection.host}:${connection.autoSessions ? 'auto' : connection.port}${(runtime?.remoteWorkDir || connection.remoteWorkDir) ? ` · ${runtime?.remoteWorkDir || connection.remoteWorkDir}` : ''}`,
          ),
          connection.autoSessions
            ? h(
                'div',
                { className: 'vb-actions' },
                h(
                  Button,
                  {
                    disabled: Boolean(busy) || instanceBusy,
                    onClick: () => discoverInstances({ allWorkDirs: instances?.allWorkDirs === true }),
                  },
                  instancesOpen ? label('instances.refresh') : label('instances.choose'),
                ),
                instancesOpen && instances?.allWorkDirs !== true
                  ? h(
                      Button,
                      { disabled: Boolean(busy) || instanceBusy, onClick: () => discoverInstances({ allWorkDirs: true }) },
                      label('instances.scanAll'),
                    )
                  : null,
                runtime?.instance
                  ? h('span', { className: 'vb-chip' }, `${label('instances.selectedScope')}: :${runtime.instance.port}`)
                  : null,
              )
            : null,
          instancesOpen
            ? h(
                'div',
                { className: 'vb-field' },
                instances?.error
                  ? h('div', { className: 'vb-error' }, `${label('instances.failed')}: ${instances.error}`)
                  : h(InstanceList, {
                      rows: instances?.instances,
                      loading: instanceBusy && !instances,
                      scopeWorkDir: instances?.expectedWorkDir || runtime?.remoteWorkDir || connection.remoteWorkDir,
                      currentPort: connection.instancePort,
                      busy: Boolean(busy) || instanceBusy,
                      onUse: chooseInstance,
                    }),
                instances?.setupPath
                  ? h('div', { className: 'vb-muted' }, `${label('instances.setupHint')} `, h('code', { className: 'vb-code' }, instances.setupPath))
                  : null,
                h('div', { className: 'vb-muted' }, label('instances.selectHint')),
              )
            : null,
          runtime?.tunnel
            ? h(
                'div',
                { className: 'vb-row vb-gap6 vb-wrap' },
                h(
                  'span',
                  { className: `vb-chip tunnel-${runtime.tunnel.alive ? 'up' : 'down'}` },
                  `${label('conn.tunnel')}: ${runtime.tunnel.alive ? label('conn.tunnelUp') : label('conn.tunnelDown')}`,
                ),
                runtime.tunnel.localPort
                  ? h(
                      'span',
                      { className: 'vb-mono vb-muted' },
                      `localhost:${runtime.tunnel.localPort} → 127.0.0.1:${runtime.tunnel.remotePort}`,
                    )
                  : null,
              )
            : null,
          broker
            ? h('div', { className: 'vb-muted' }, `${label('conn.broker')}: ${broker.state} · ${label('conn.brokerCounts')}: ${broker.connections ?? 0} / ${broker.calls ?? 0} / ${broker.failures ?? 0}`)
            : null,
          runtime?.tunnel && !runtime.tunnel.alive
            ? h('div', { className: 'vb-hint' }, label('conn.tunnelLostHint'))
            : null,
          h(HostKeyPrompt, { connection, pending, busy, invoke, subInstanceId }),
          testInfo ? h(Button, { onClick: () => setTestInfo(null) }, label('deploy.dismiss')) : null,
          testInfo && !testInfo.ok
            ? h('div', { className: 'vb-error' }, `SSH test: ${testInfo.detail || 'failed'}`)
            : testInfo?.ok
              ? h('div', { className: 'vb-muted' }, testInfo.detail || 'SSH test succeeded')
              : null,
          testInfo?.daemon && (!runtime?.daemon || runtime.daemon.state !== 'ready')
            ? h(
                'div',
                { className: 'vb-row vb-gap6' },
                h('span', { className: `vb-chip daemon-${testInfo.daemon.state || 'unknown'}` }, `${label('daemon.title')}: ${daemonLabel(testInfo.daemon)}`),
                testInfo.daemon.summary ? h('span', { className: 'vb-muted vb-ellipsis' }, testInfo.daemon.summary) : null,
              )
            : null,
          runtime?.health?.summary && !daemonReady ? h('div', { className: 'vb-muted' }, runtime.health.summary) : null,
          h(
            'details',
            { className: 'vb-advanced' },
            h('summary', null, label('conn.details')),
            runtime?.instance
              ? h('div', { className: 'vb-mono vb-muted vb-wrap' }, `instance ${runtime.instance.port} · pid ${runtime.instance.pid} · ${runtime.instance.work_dir}`)
              : null,
            runtime?.stage ? h('div', { className: 'vb-muted' }, `stage: ${runtime.stage}`) : null,
            compatibility.build ? h('div', { className: 'vb-mono vb-muted vb-wrap' }, compatibility.build) : null,
            runtime?.tunnel?.pid
              ? h('div', { className: 'vb-mono vb-muted vb-wrap' }, `tunnel pid ${runtime.tunnel.pid}`)
              : null,
            agents.length
              ? h(
                  'div',
                  { className: 'vb-mono vb-muted vb-wrap' },
                  agents.slice(0, 4).map((agent) => (agentLabel ? agentLabel(agent.sessionId) : shortId(agent.sessionId))).join(' · '),
                )
              : null,
          ),
          compatibility.warning ? h('div', { className: 'vb-hint' }, compatibility.warning) : null,
          dialogBlocked
            ? h(
                'div',
                { className: 'vb-warn' },
                h('div', { className: 'vb-strong' }, `${label('conn.dialogHint')} ${dialogTitle || 'Virtuoso dialog'}`),
                h('div', null, label('conn.dialogClickHint')),
              )
            : null,
          dialogIndeterminate
            ? h(
                'div',
                { className: 'vb-hint' },
                `${label('conn.dialogUnknownHint')}${runtime.dialog.error ? ` ${runtime.dialog.error}` : ''}`,
              )
            : null,
          showSetupHint
            ? h(
                'div',
                { className: 'vb-hint' },
                label('conn.ciwHint'),
                ' ',
                h('code', { className: 'vb-code' }, runtime.setupHint),
                h(Button, { onClick: () => setDismissedHint(hintKey) }, label('deploy.dismiss')),
              )
            : null,
          !daemonReady && runtime?.wasReady && !dialogBlocked
            ? h('div', { className: 'vb-hint' }, label('conn.daemonLostHint'))
            : null,
          runtime?.error ? h('div', { className: 'vb-error' }, runtime.error) : null,
          runtime?.errorDetail && (runtime.state === 'error' || runtime.state === 'waiting')
            ? h(
                'details',
                { className: 'vb-field' },
                h('summary', { className: 'vb-muted' }, label('conn.failureDetails')),
                h('pre', { className: 'vb-pre' }, JSON.stringify(runtime.errorDetail, null, 2)),
              )
            : null,
          runtime?.pending ? h('div', { className: 'vb-muted' }, `${label('state.starting')}…`) : null,
        )
      }

      function SetupBanner(props) {
        const { setup, busy, invoke } = props
        const [prompt, setPrompt] = React.useState(null)
        if (!setup) return null
        const install = async (confirm = false) => {
          const result = await invoke('setup.install', { confirm })
          if (result?.needsConfirmation) setPrompt(result)
          else setPrompt(null)
        }
        const backends = setup.backends
        const backendLine = backends
          ? `${label('backends.openssh')}: ${backends.openssh?.available ? backends.openssh.version || 'ok' : label('backends.missing')} · ${label('backends.paramiko')}: ${backends.paramiko?.installed ? backends.paramiko.version || label('backends.installed') : label('backends.missing')}`
          : null
        const pythonUnsupported = setup.python?.ok === false
        const pythonWarning = pythonUnsupported
          ? h('div', { className: 'vb-error' }, label('setup.pythonRequirement'))
          : null
        const promptCard = prompt
          ? h(
              'div',
              { className: 'vb-warn' },
              h('div', null, prompt.message || label('backends.confirmMissing')),
              h(
                'div',
                { className: 'vb-actions' },
                h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: () => install(true) }, label('backends.installAnyway')),
                h(Button, { disabled: Boolean(busy), onClick: () => setPrompt(null) }, label('cancel')),
              ),
            )
          : null
        if (setup.installed) {
          return h(
            'div',
            { className: 'vb-ok' },
            h('div', { className: 'vb-row vb-between vb-wrap' },
              h('span', null, h('strong', null, `${label('setup.installed')}`), ` · ${setup.source?.mode ?? ''}${setup.venv?.package?.version ? ` · v${setup.venv.package.version}` : ''}`),
              h('span', { className: 'vb-muted vb-ellipsis' }, setup.venv?.path || ''),
            ),
            backendLine ? h('div', { className: 'vb-muted' }, backendLine) : null,
            pythonWarning,
            backends?.openssh?.available === false
              ? h('div', { className: 'vb-error' }, label('backends.confirmMissing'))
              : null,
            promptCard,
          )
        }
        return h(
          'div',
          { className: 'vb-warn' },
          h('div', null, label('setup.notInstalled')),
          backendLine ? h('div', { className: 'vb-muted' }, backendLine) : null,
          pythonWarning,
          h(
            'div',
            { className: 'vb-row vb-wrap' },
            h(Button, { tone: 'primary', disabled: Boolean(busy) || pythonUnsupported, onClick: () => install(false) }, busy ? label('setup.installing') : label('install')),
            h(Button, { disabled: Boolean(busy), onClick: () => invoke('setup.refresh', {}) }, label('refresh')),
            setup.error ? h('span', { className: 'vb-error' }, setup.error) : null,
          ),
          promptCard,
        )
      }

      function pathLeaf(value) {
        const text = String(value || '').replace(/[\\/]+$/, '')
        return text.split(/[\\/]/).filter(Boolean).at(-1) || ''
      }

      /** Leaf of a remote POSIX workdir (used for names, not for matching). */
      function workDirLeaf(value) {
        return pathLeaf(String(value || '').replace(/\\/g, '/'))
      }

      /** Normalize a remote POSIX path like posixpath.normpath. */
      function normalizeRemotePath(value) {
        const text = String(value || '').trim()
        if (!text) return ''
        const absolute = text.startsWith('/')
        const doubleSlash = text.startsWith('//') && !text.startsWith('///')
        const parts = []
        for (const part of text.split('/')) {
          if (!part || part === '.') continue
          if (part === '..') {
            if (parts.length && parts[parts.length - 1] !== '..') parts.pop()
            else if (!absolute) parts.push(part)
            continue
          }
          parts.push(part)
        }
        const joined = parts.join('/')
        if (doubleSlash) return joined ? `//${joined}` : '//'
        if (absolute) return joined ? `/${joined}` : '/'
        return joined || '.'
      }

      function sameRemotePath(actual, expected) {
        const wanted = String(expected || '').trim()
        return Boolean(wanted) && normalizeRemotePath(actual) === normalizeRemotePath(wanted)
      }

      /** Connections that reach the same SSH endpoint belong to one server group. */
      function serverKey(connection) {
        return [
          connection?.kind === 'local' ? 'local' : 'remote',
          connection?.user || '',
          connection?.host || '',
          Number(connection?.sshPort) || 22,
          connection?.jumpHost || '',
          connection?.jumpUser || '',
        ].join('|')
      }

      function serverLabel(connection) {
        const user = connection?.user ? `${connection.user}@` : ''
        const host = connection?.host || 'local'
        const port = Number(connection?.sshPort) || 22
        const jump = connection?.jumpHost
          ? ` via ${connection.jumpUser ? `${connection.jumpUser}@` : ''}${connection.jumpHost}`
          : ''
        return `${user}${host}${port !== 22 ? `:${port}` : ''}${jump}`
      }

      function groupConnections(connections) {
        const groups = []
        const byKey = new Map()
        for (const connection of connections || []) {
          const key = serverKey(connection)
          let group = byKey.get(key)
          if (!group) {
            group = { key, server: connection, label: serverLabel(connection), connections: [] }
            byKey.set(key, group)
            groups.push(group)
          }
          group.connections.push(connection)
        }
        return groups
      }

      /**
       * Watch tasks grouped the way the connection section groups servers: one
       * block per connection, in server order, with the tasks of a connection
       * the settings no longer know collected at the end.
       */
      function groupTasks(tasks, connections) {
        const byConnection = new Map()
        for (const task of tasks || []) {
          const id = String(task?.connectionId || '')
          const list = byConnection.get(id) ?? []
          list.push(task)
          byConnection.set(id, list)
        }
        const groups = []
        const seen = new Set()
        for (const server of groupConnections(connections || [])) {
          for (const connection of server.connections) {
            const id = String(connection.id)
            const list = byConnection.get(id)
            if (!list?.length) continue
            seen.add(id)
            groups.push({ key: id, label: connection.name || id, known: true, tasks: list })
          }
        }
        for (const [id, list] of byConnection) {
          if (seen.has(id) || !list.length) continue
          groups.push({ key: id, label: id, known: false, tasks: list })
        }
        return groups
      }

      /**
       * Base connection plus every workdir sub-instance, in the shape used to
       * match a discovered instance to the configuration it already belongs to.
       */
      function connectionTargets(connection) {
        const targets = [
          {
            connection,
            subInstanceId: undefined,
            name: connection.name,
            workDir: connection.remoteWorkDir || '',
            port: Number(connection.instancePort) || 0,
          },
        ]
        for (const sub of connection.subInstances ?? []) {
          targets.push({
            connection,
            subInstanceId: sub.id,
            name: `${connection.name} / ${sub.name || workDirLeaf(sub.workDir) || 'workdir'}`,
            workDir: sub.workDir || '',
            port: Number(sub.instancePort) || 0,
          })
        }
        return targets
      }

      /** The configured target a discovered row belongs to, by workdir first. */
      function instanceOwner(connections, row) {
        const port = Number(row?.port) || 0
        const workDir = String(row?.work_dir || '')
        const targets = (connections || []).flatMap(connectionTargets)
        const byWorkDir = targets.find((target) => target.workDir && sameRemotePath(target.workDir, workDir))
        if (byWorkDir) return byWorkDir
        return targets.find((target) => target.port && target.port === port)
      }

      function uniqueConnectionName(base, connections) {
        const stem = String(base || '').trim() || 'connection'
        const names = new Set((connections || []).map((item) => String(item.name || '').toLowerCase()))
        if (!names.has(stem.toLowerCase())) return stem
        for (let index = 2; index < 100; index += 1) {
          const candidate = `${stem}-${index}`
          if (!names.has(candidate.toLowerCase())) return candidate
        }
        return `${stem}-${Date.now().toString(36)}`
      }

      function newConnectionDraft(overrides = {}) {
        return {
          name: '',
          host: '',
          user: '',
          port: '',
          autoSessions: false,
          instancePort: '',
          sshPort: 22,
          localPort: '',
          jumpHost: '',
          jumpUser: '',
          sshMaxSessions: '',
          sshProxy: '',
          daemonHost: '',
          deployHost: '',
          guiHost: '',
          spectreHost: '',
          remoteWorkDir: '',
          daemonSetup: '',
          remoteScratchRoot: '',
          clientId: '',
          subInstances: [],
          sshBackend: 'paramiko',
          envShell: 'auto',
          cadenceEnvScript: '',
          identityFile: '',
          notes: '',
          enabled: true,
          kind: 'remote',
          ...overrides,
        }
      }

      function draftFromServer(group, connections) {
        const base = group.connections.find((item) => item.autoSessions) ?? group.connections[0] ?? {}
        return newConnectionDraft({
          name: uniqueConnectionName(base.host || 'connection', connections),
          host: base.host || '',
          user: base.user || '',
          sshPort: base.sshPort ?? 22,
          autoSessions: true,
          jumpHost: base.jumpHost || '',
          jumpUser: base.jumpUser || '',
          sshProxy: base.sshProxy || '',
          sshMaxSessions: base.sshMaxSessions ?? '',
          sshBackend: base.sshBackend || 'paramiko',
          envShell: base.envShell || 'auto',
          cadenceEnvScript: base.cadenceEnvScript || '',
          identityFile: base.identityFile || '',
          remoteScratchRoot: base.remoteScratchRoot || '',
          daemonHost: base.daemonHost || '',
          deployHost: base.deployHost || '',
          guiHost: base.guiHost || '',
          spectreHost: base.spectreHost || '',
          clientId: base.clientId || '',
          notes: base.notes || '',
          kind: base.kind === 'local' ? 'local' : 'remote',
        })
      }

      function draftFromInstance(group, row, scan, connections) {
        const draft = draftFromServer(group, connections)
        const leaf = workDirLeaf(row?.work_dir)
        return {
          ...draft,
          name: uniqueConnectionName(leaf || draft.host || 'connection', connections),
          remoteWorkDir: String(row?.work_dir || ''),
          instancePort: String(row?.port || ''),
          daemonSetup: scan?.setupPath || draft.daemonSetup || '',
          notes: label('conn.addedFromDiscovery'),
        }
      }

      // A request made from the right-sidebar panel; the settings page consumes
      // it (even when it mounts after the click) and opens the editor prefilled.
      const newConnectionRequests = { draft: null, listeners: new Set() }
      function requestNewConnection(draft) {
        newConnectionRequests.draft = draft
        for (const listener of [...newConnectionRequests.listeners]) {
          try {
            listener(draft)
          } catch {
            // One listener must not break the request.
          }
        }
        try {
          ctx.layout.selectPanel(PANEL_ID)
        } catch {
          // The panel may not be mounted in a headless harness.
        }
      }
      function takeNewConnectionRequest() {
        const draft = newConnectionRequests.draft
        newConnectionRequests.draft = null
        return draft
      }

      // Pure presentation helpers, exposed for the Node tests. DSH only reads
      // inject/apply from the plugin object, so this stays internal.
      apply.__test = { groupConnections, groupTasks, connectionTargets, instanceOwner, normalizeRemotePath, instanceErrorHint, daemonCompatibility, openTaskWatcher }

      function historyTypeKey(kind) {
        const text = String(kind || '')
        if (text.startsWith('script.')) return 'history.script'
        if (text.startsWith('runtime.')) return 'history.runtime'
        if (text.startsWith('connection.')) return 'history.connection'
        if (text.startsWith('setup.')) return 'history.setup'
        if (text.startsWith('shell.')) return 'history.shell'
        if (text === 'api') return 'history.tool'
        return 'history.operation'
      }

      function historyText(value) {
        if (value === undefined || value === null || value === '') return undefined
        return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      }

      function HistoryItem(props) {
        const { item, invoke } = props
        const [open, setOpen] = React.useState(false)
        const [job, setJob] = React.useState(undefined)
        const [loading, setLoading] = React.useState(false)
        const isScript = item.kind === 'script.run' && Boolean(item.meta?.jobId)
        const running = item.state === 'running'
        const loadJob = React.useCallback(async () => {
          if (!isScript || job || loading) return
          setLoading(true)
          const timeout = setTimeout(() => setLoading(false), 15_000)
          try {
            const result = await invoke('script.status', { job: item.meta.jobId })
            if (result) setJob(result)
          } finally {
            clearTimeout(timeout)
            setLoading(false)
          }
        }, [invoke, isScript, item.meta?.jobId, job, loading])
        const toggle = () => {
          const next = !open
          setOpen(next)
          if (next && isScript && !job) loadJob()
        }
        const code = job?.codePreview ?? item.codePreview
        const resultValue = job
          ? job.result !== undefined
            ? job.result
            : job.error || job.errorOutput || job.output
          : item.output ?? item.detail
        const resultContent = historyText(resultValue)
        // A call that carries code shows it as code; everything else shows what
        // it was asked to do.
        const inputContent = code ? undefined : historyText(item.input)
        const state = item.state || 'succeeded'
        const section = (labelKey, content, emptyKey, dataState) =>
          h(
            'div',
            { className: 'vb-history-section' },
            h('div', { className: 'vb-history-section-label' }, label(labelKey)),
            content
              ? h('pre', { className: 'vb-history-code', 'data-state': dataState }, h('code', null, content))
              : h(
                  'div',
                  { className: 'vb-history-empty' },
                  loading ? label('history.loading') : running ? label('history.running') : label(emptyKey),
                ),
          )
        const resultSection = () => section('history.result', resultContent, 'history.noResult', state === 'ok' ? undefined : state)
        return h(
          'div',
          { className: 'vb-history-item' },
          h(
            'button',
            {
              type: 'button',
              className: 'vb-history-head',
              'aria-expanded': open,
              onClick: toggle,
            },
            running ? h('span', { className: 'vb-op-pulse' }) : h('span', { className: 'vb-dot running' }),
            h('span', { className: 'vb-history-type' }, `${label(historyTypeKey(item.kind))}:`),
            h('span', { className: 'vb-history-label', title: item.label || item.kind }, item.label || item.kind),
            h('span', { className: 'vb-history-state', 'data-state': state },
              stateLabel(state) + (item.mcp && Number.isFinite(item.durationMs) ? ` · ${item.durationMs} ms` : '')),
            h('span', { className: 'vb-history-chevron', 'aria-hidden': true }, open ? '▾' : '▸'),
          ),
          open
            ? h(
                'div',
                { className: 'vb-history-body' },
                isScript || code
                  ? h(React.Fragment, null, section('history.code', code, 'history.noContent'), resultSection())
                  : h(
                      React.Fragment,
                      null,
                      inputContent ? section('history.input', inputContent, 'history.noContent') : null,
                      resultSection(),
                    ),
              )
            : null,
        )
      }

      function mcpServers(agent, runtimes, connections) {
        const servers = new Map()
        function add(runtimeId, connectionId, lastUsedAt) {
          if (!runtimeId && !connectionId) return
          const key = runtimeId ? `runtime:${runtimeId}` : `connection:${connectionId}`
          if (servers.has(key)) return
          const runtime = runtimeId && runtimes?.find((item) => item.id === runtimeId)
          const connection = connections?.find((item) => item.id === connectionId)
          const name = runtime ? [runtime.name, runtime.subInstanceName].filter(Boolean).join(' / ') : connection?.name || runtimeId || connectionId
          servers.set(key, { key, name, lastUsedAt, gray: !agent.active })
        }
        for (const entry of agent.labels ?? []) add(entry.runtimeId, entry.connectionId, entry.time)
        for (const id of Object.keys(agent.runtimes ?? {})) add(id, null, agent.lastUsedAt)
        return [...servers.values()]
      }

      // Adapt safe MCP metadata to the same expandable tool row as native calls.
      function mcpHistoryAction(entry, connections, runtimes, sequence) {
        const state = entry.state === 'ok' ? 'succeeded' : entry.state
        const connection = connections?.find(c => c.id === entry.connectionId)
        const runtime = runtimes?.find(r => r.id === entry.runtimeId)
        return {
          id: `mcp:${entry.time}:${sequence}`, kind: 'api', mcp: true,
          label: entry.label, state, durationMs: entry.durationMs,
          input: {
            operation: entry.label,
            connection: connection?.name || entry.connectionId,
            runtime: runtime ? [runtime.name, runtime.subInstanceName].filter(Boolean).join(' / ') || entry.runtimeId : entry.runtimeId,
            startedAt: new Date(entry.time).toLocaleString(),
          },
          output: state === 'running' ? undefined : { state: stateLabel(state), durationMs: entry.durationMs },
        }
      }

      function AgentHistory(props) {
        const { agent, actions, sessionName, invoke, current, runtimes, onOpenSession } = props
        const [open, setOpen] = React.useState(false)
        const agentId = String(agent.sessionId)
        const isActive = agent.active !== undefined ? Boolean(agent.active) : Boolean(agent.live)
        const mcp = agent.kind === 'mcp'
        const displayName = mcp ? [agent.name, agent.client].filter(Boolean).join(' · ') || 'MCP' : sessionName(agentId)
        const serverEntries = mcp ? mcpServers(agent, runtimes, props.connections) : (runtimes || [])
          .map((runtime) => {
            const usage = (runtime.agents || []).find((entry) => String(entry.sessionId) === agentId)
            if (!usage) return undefined
            const lastUsedAt = Number(usage.lastUsedAt || 0)
            const age = Math.max(0, Date.now() - lastUsedAt)
            const active =
              ['running', 'waiting', 'starting', 'connecting'].includes(runtime.state) ||
              runtime.health?.daemonResponsive === true
            return {
              key: runtime.id,
              name: runtime.subInstanceName ? `${runtime.name} / ${runtime.subInstanceName}` : runtime.name,
              lastUsedAt,
              age,
              active,
              gray: !active && age > 10 * 60_000,
            }
          })
          .filter((entry) => entry && (entry.active || entry.age <= 30 * 60_000))
          .sort((left, right) => Number(right.active) - Number(left.active) || right.lastUsedAt - left.lastUsedAt)
        const agentActions = mcp ? (agent.labels ?? []).map((entry, index) =>
          mcpHistoryAction(entry, props.connections, runtimes, agent.calls - index))
          : actions.filter((action) => String(action.agentId || '') === agentId)
        const running = agentActions.filter((action) => action.state === 'running')
        const completed = mcp ? agentActions.filter((entry) => entry.state !== 'running') : agentActions
          .filter((action) => action.state !== 'running')
          .sort((left, right) => (right.finishedAt ?? right.startedAt) - (left.finishedAt ?? left.startedAt))
          .slice(0, 20)
        // A label outlives the action it names only when that action left the
        // list; while the action itself is shown, it is the entry.
        const listedActionIds = new Set([...running, ...completed].map((action) => String(action.id)))
        const apiHistory = mcp ? [] : (agent.labels ?? [])
          .filter((entry) => !/^(script:|runtime\.|connection\.|setup\.|shell\.)/.test(String(entry.label || '')))
          .filter((entry) => !entry.actionId || !listedActionIds.has(String(entry.actionId)))
          .slice(0, 8)
          .map((entry, index) => ({
            id: `api:${agentId}:${entry.time}:${index}`,
            kind: 'api',
            label: entry.label,
            state: 'succeeded',
            startedAt: entry.time,
            finishedAt: entry.time,
            api: true,
          }))
        const history = [...completed, ...apiHistory]
        const renderItem = (item) => h(HistoryItem, { key: item.id, item, invoke })
        return h(
          'div',
          { className: `vb-agent-group${isActive ? '' : ' inactive'}${current ? ' current' : ''}` },
          h(
            'button',
            {
              type: 'button',
              className: 'vb-agent-head',
              'aria-expanded': open,
              title: mcp ? displayName : `${agentId} — ${label('agents.openHint')}`,
              onClick: () => setOpen((value) => !value),
              onDoubleClick: mcp ? undefined : () => onOpenSession?.(agentId),
            },
            h('span', { className: `vb-dot ${isActive ? 'running' : ''}` }),
            mcp ? h('span', { className: 'vb-agent-badge' }, 'MCP') : null,
            h('span', { className: 'vb-agent-name', title: mcp ? displayName : agentId }, displayName),
            current ? h('span', { className: 'vb-agent-badge' }, label('agents.current')) : null,
            h('span', { className: 'vb-agent-count' }, `${agent.calls} ${label('agents.calls')}`),
            isActive && !mcp ? null : h('span', { className: 'vb-agent-status' }, label(isActive ? 'agents.active' : 'agents.inactive')),
            h('span', { className: 'vb-agent-chevron', 'aria-hidden': true }, open ? '▾' : '▸'),
          ),
          h(
            'div',
            { className: 'vb-agent-last' },
            h('span', { className: 'vb-agent-last-time' }, `${label('agents.last')} ${relativeTime(agent.lastUsedAt)}`),
            serverEntries.length
              ? h(
                  'span',
                  { className: 'vb-agent-servers' },
                  serverEntries.map((server) =>
                    h(
                      'span',
                      {
                        className: `vb-server-pill${server.gray ? ' inactive' : ''}`,
                        key: server.key,
                        title: `${server.name} · ${relativeTime(server.lastUsedAt)}`,
                      },
                      server.name,
                    ),
                  ),
                )
              : null,
          ),
          running.length
            ? h(
                'div',
                { className: 'vb-agent-ongoing' },
                running.map(renderItem),
              )
            : null,
          open
            ? history.length
              ? h('div', { className: 'vb-history-list' }, history.map(renderItem))
              : h('div', { className: 'vb-empty-history' }, label('history.noHistory'))
            : null,
        )
      }

      const TASK_TERMINAL_STATES = ['delivered', 'undelivered', 'error', 'stale', 'cancelled']
      const TASK_PILL_TONES = {
        watching: 'starting',
        satisfied: 'waiting',
        delivered: 'succeeded',
        undelivered: 'error',
        error: 'error',
        stale: 'waiting',
        cancelled: 'stopped',
      }

      function taskSource(origin) {
        if (origin?.kind === 'dsh') return label('tasks.session') + ': ' + (origin.sessionId || '—')
        if (origin?.kind === 'mcp') return label('tasks.key') + ': ' + (origin.keyName || origin.keyId || '—')
        return label('tasks.unknownSource')
      }

      function etaDuration(seconds) {
        const total = Math.ceil(seconds)
        const hours = Math.floor(total / 3600)
        const minutes = Math.floor(total / 60) % 60
        return [
          hours && hours + label('tasks.hour'),
          minutes && minutes + label('tasks.minute'),
          !hours && (total % 60 || !minutes) && total % 60 + label('tasks.second'),
        ].filter(Boolean).join(' ')
      }

      function clockDuration(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) return '--:--'
        return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60].map(v => String(v).padStart(2, '0')).join(':')
      }

      function estimatedFinish(sample, start, at, now) {
        const p = sample.progress
        if (sample.state === 'finished' || sample.state === 'failed' || p === 100 || sample.phase === 'finalizing') return
        let finish
        if (Number.isFinite(sample.etaSeconds) && sample.etaSeconds >= 0) finish = at + sample.etaSeconds * 1000
        else if (Number.isFinite(p) && p > 0 && p < 100 && start && at > start) finish = start + (at - start) * 100 / p
        if (finish >= now && finish <= 8.64e15) return finish
      }

      function slowestRun(runs, task, now) {
        let finish, progress, lowest
        for (const run of runs) {
          if (runStatus(run) !== 'running' || run.phase === 'finalizing' || run.progress === 100) continue
          const p = run.progress
          const measured = Number.isFinite(p) && p >= 0 && p < 100
          if (measured) lowest = Math.min(lowest ?? p, p)
          const eta = estimatedFinish(run, run.startedAt || task.createdAt, task.lastSample?.at || now, now)
          if (eta != null && (finish == null || eta > finish)) {
            finish = eta
            progress = measured ? p : undefined
          }
        }
        return { finish, progress: progress ?? lowest }
      }

      function TaskClock({ task, sample = {}, watching, now, runFinish, preview }) {
        const at = task.lastSample?.at || now
        const stop = sample.endedAt || (!watching && (task.lastSample?.endedAt || task.lastSample?.at || task.updatedAt)) || undefined
        const actual = Number.isFinite(sample.runtimeSeconds) ? sample.runtimeSeconds : undefined
        const start = sample.startedAt || (stop && actual != null ? stop - actual * 1000 : task.createdAt)
        const elapsed = actual ?? (((watching ? now : stop) - start) / 1000)
        const finish = watching ? runFinish ?? estimatedFinish(sample, start, at, now) : undefined
        const end = watching ? finish : stop
        const stamp = ms => ms ? new Date(ms).toLocaleString() : '--:--'
        const time = ms => {
          const date = ms && new Date(ms)
          const pad = n => String(n).padStart(2, '0')
          const day = date ? [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') : '----‑--‑--'
          return h('time', null, h('span', null, day), ' ', date ? date.toTimeString().slice(0, 5) : '--:--')
        }
        const title = [
          stamp(start),
          Number.isFinite(elapsed) && elapsed >= 0 ? label('tasks.elapsed') + ': ' + Number(elapsed.toFixed(3)) + label('tasks.second') : '',
          finish && start && finish >= start ? label('tasks.length') + ': ' + etaDuration((finish - start) / 1000) : '',
          stamp(end),
        ].filter(Boolean).join(' · ')
        const remaining = clockDuration(Math.max(0, Math.ceil((finish - now) / 60000) * 60))
        if (preview) return h('div', { className: 'vb-clock vb-muted', title },
          h('span', null, label('tasks.elapsed')), h('b', null, clockDuration(elapsed)),
          h('span', null, label('tasks.left')), h('b', null, remaining),
          h('span', null, label('tasks.startTime')), time(start),
          h('span', null, label('tasks.endTime')), finish ? time(finish) : h('b', null, '--:--'),
        )
        return h('div', { className: 'vb-clock vb-muted', title, 'aria-label': title },
          time(start), h('i', null),
          h('span', null, h('b', null, clockDuration(elapsed)),
            watching ? ' / ' + label('tasks.eta') : null,
            watching ? h('b', null, remaining) : null),
          h('i', null), time(end),
        )
      }

      function TrashButton({ title, disabled, onClick }) {
        return h('button', { type: 'button', className: 'vb-btn vb-trash', title, 'aria-label': title, disabled, onClick },
          h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', stroke: 'currentColor', fill: 'none', strokeWidth: 1.8, 'aria-hidden': true },
            h('path', { d: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7' })))
      }

      function NextSample({ task }) {
        return h('span', { className: 'vb-task-next' }, label('tasks.next') + ': ' + relativeTimeUntil(task.nextSampleAt))
      }

      function runStatus({ state, phase, progress }) {
        if (['failed', 'error'].includes(state) || ['failed', 'error'].includes(phase)) return 'failed'
        if (state === 'finished' || phase === 'finished') return 'finished'
        // Spectre reports running/waiting before the start receipt arrives.
        if (['waiting', 'pending', 'queued'].includes(phase) || ['waiting', 'pending', 'queued'].includes(state)) return 'pending'
        if (['setup', 'preprocessing', 'pre-processing'].includes(phase) ||
            (['initializing', 'startup'].includes(phase) && !(progress > 0))) return 'setup'
        if (['processing', 'postprocessing', 'post-processing'].includes(phase)) return 'processing'
        return 'running'
      }

      function taskStatus(task, sample, states) {
        const own = runStatus(sample)
        if (task.state === 'error' || sample.ok === false || own === 'failed' || states.includes('failed')) return 'failed'
        if (own === 'finished') return 'finished'
        // A multi-step checker can retain the previous simulation's measurements.
        if (task.state === 'watching' && (own === 'setup' || own === 'processing')) return own
        if (states.includes('running')) return 'running'
        if (states.includes('processing')) return 'processing'
        if (states.includes('setup')) return 'setup'
        if (states.includes('pending')) return 'pending'
        if (states.length) return task.state === 'watching' ? 'processing' : 'finished'
        if (task.brief?.criterion === 'failed') return 'failed'
        if (task.brief?.criterion === 'finished') return 'finished'
        if (task.state === 'watching' && !sample.state && !sample.phase && !Number.isFinite(sample.progress)) return 'setup'
        return own
      }

      function SimulationBar({ tone, value, title, watching }) {
        const fill = watching && value == null && ['setup', 'processing', 'running'].includes(tone) ? 'bounce'
          : tone === 'pending' || value == null || (tone === 'failed' && value === 0) ? 'solid' : 'progress'
        return h('div', { className: 'vb-sim-bar', 'data-sim': tone, 'data-fill': fill },
          h('progress', { max: 100, value: fill === 'bounce' ? undefined : value, 'aria-label': title }),
          fill === 'bounce' ? h('span', { className: 'vb-sim-bounce', 'aria-hidden': true }) : null,
        )
      }

      function SimulationProgress({ sample, name, watching, task, now, preview }) {
        const { phase, state } = sample
        const runs = !name && Array.isArray(sample.runs) ? sample.runs : []
        const states = runs.map(runStatus)
        const tone = name ? runStatus(sample) : taskStatus(task, sample, states)
        const terminal = state === 'finished' || state === 'failed' || state === 'error'
        const slowest = watching && !terminal && Array.isArray(sample.runs) ? slowestRun(sample.runs, task, now) : null
        const progress = tone === 'setup' || tone === 'processing' ? undefined : slowest?.progress ?? sample.progress
        const finalizing = watching && tone === 'running' && (progress === 100 || phase === 'finalizing')
        const measured = !finalizing && Number.isFinite(progress) && progress >= 0 && progress <= 100
        const status = label('tasks.' + (finalizing ? 'finalizing' : tone))
        const title = name || label('tasks.percent')
        return h('div', { className: 'vb-task-meter' },
          h('div', { className: 'vb-row vb-wrap vb-muted' },
            h('span', { className: 'vb-strong vb-ellipsis', title }, title),
            measured ? h('span', null, Number(progress.toFixed(1)) + '%') : null,
            status ? h('span', null, status) : null,
            phase && phase !== state && phase !== tone && !finalizing ? h('span', null, phase) : null,
            !name && watching ? h(NextSample, { task }) : null,
          ),
          measured || watching || name || runs.length || tone === 'failed' || tone === 'finished'
            ? h(SimulationBar, { tone, watching, value: measured ? progress : undefined, title }) : null,
          runs.length > 1 ? h('div', { className: 'vb-sim-strip', role: 'group', 'aria-label': label('tasks.runs') },
            runs.map((run, index) => {
              const description = (run.name || '#' + (index + 1)) + ': ' + label('tasks.' + states[index])
              return h('span', { key: index, 'data-sim': states[index], role: 'img', title: description, 'aria-label': description })
            }),
          ) : null,
          h(TaskClock, { task, sample, watching: watching && !terminal, now, runFinish: slowest?.finish, preview }),
        )
      }

      // A tab can mount after the overlay closes. Keep only the latest jump,
      // and let the matching row consume it after its ancestors have unfolded.
      function openTaskWatcher(task) {
        ctx.sidebarRight.openTab(KIND)
        publishState({ taskJump: { connectionId: task.connectionId, id: task.id, until: Date.now() + 15_000 } })
      }

      function focusTaskRow(element, jump) {
        if (!element) return
        window.requestAnimationFrame(() => {
          if (!element.isConnected || stateChannel.taskJump !== jump || Date.now() > jump.until) return
          element.focus({ preventScroll: true })
          element.scrollIntoView({ block: 'center', inline: 'nearest' })
          publishState({ taskJump: null })
        })
      }

      function TaskRow(props) {
        const { task, busy, invoke } = props
        const [briefOpen, setBriefOpen] = React.useState(false)
        const [sampleOpen, setSampleOpen] = React.useState(false)
        const terminal = TASK_TERMINAL_STATES.includes(task.state)
        const source = taskSource(task.origin)
        const sample = task.lastSample
        const simulation = task.kind === 'wait_for_simulation'
        const runs = simulation && Array.isArray(sample?.runs) ? sample.runs : []
        const watching = task.state === 'watching'
        const [tick, setTick] = React.useState(Date.now())
        React.useEffect(() => {
          if (!watching) return
          const timer = setInterval(() => setTick(Date.now()), 1000)
          return () => clearInterval(timer)
        }, [watching])
        const now = Math.max(tick, sample?.at || 0)
        const meter = simulation ? h(SimulationProgress, { sample: sample || {}, watching, task, now, preview: props.preview }) : h('div', { className: 'vb-task-meter' },
          watching ? h(SimulationBar, { tone: 'processing', watching, title: label('tasks.kind.resource') }) : null,
          h(TaskClock, { task, watching, now, preview: props.preview }),
          h('div', { className: 'vb-row vb-wrap vb-muted' },
            h('span', null, `${label('tasks.progress')}: ${task.consecutive}/${task.requiredConsecutive}`),
            watching ? h(NextSample, { task }) : null,
          ),
        )
        if (props.preview) return h('div', { className: 'vb-watch-preview' },
          h('div', { className: 'vb-muted' }, [props.connectionName, task.subInstanceId, task.condition].filter(Boolean).join(' · ')),
          meter,
        )
        const session = task.origin?.kind === 'dsh' && task.origin.sessionId
        const sampleText = sample ? (sample.ok ? sample.summary || '' : sample.error || '') : ''
        return h(
          'div',
          {
            className: 'vb-task', tabIndex: -1, role: 'group', 'aria-label': task.label || task.id,
            ref: props.jump ? element => focusTaskRow(element, props.jump) : undefined,
          },
          h(
            'div',
            { className: 'vb-row vb-wrap' },
            h('span', { className: 'vb-strong vb-ellipsis', title: task.label || task.id }, task.label || shortId(task.id)),
            h(Pill, { state: TASK_PILL_TONES[task.state] || '' }, label(`tasks.state.${task.state}`)),
            h('span', { className: 'vb-chip' }, label(task.kind === 'wait_for_resource' ? 'tasks.kind.resource' : 'tasks.kind.simulation')),
            task.subInstanceId ? h('span', { className: 'vb-chip' }, task.subInstanceId) : null,
          ),
          !session ? h('div', { className: 'vb-muted vb-ellipsis', title: source }, source) : null,
          task.condition ? h('div', { className: 'vb-muted vb-mono' }, task.condition) : null,
          meter,
          runs.length ? h(Section, { title: label('tasks.runs'), count: runs.length, defaultOpen: false },
            runs.map((run, index) => h(SimulationProgress, {
              key: index, task, now, sample: run, name: run.name || '#' + (index + 1), watching,
            })),
          ) : null,
          task.staleReason ? h('div', { className: 'vb-muted' }, task.staleReason) : null,
          h(
            'div',
            { className: 'vb-actions' },
            terminal
              ? h(TrashButton, { title: label('tasks.clean'), disabled: Boolean(busy),
                  onClick: () => invoke('task.clean', { connection: task.connectionId, task: task.id }) })
              : h(
                  Button,
                  { disabled: Boolean(busy), onClick: () => invoke('task.cancel', { connection: task.connectionId, task: task.id }) },
                  label('cancel'),
                ),
            sample ? h('button', { type: 'button', className: sample.ok === false ? 'vb-btn danger' : 'vb-btn', 'aria-expanded': sampleOpen,
              onClick: () => setSampleOpen(value => !value) }, label('tasks.lastSample') + (sample.ok === false ? ': ' + label('tasks.failed') : '')) : null,
            task.brief
              ? h(Button, { onClick: () => setBriefOpen((value) => !value) }, label(briefOpen ? 'tasks.hideBrief' : 'tasks.showBrief'))
              : null,
            session ? h('button', {
              type: 'button', className: 'vb-task-session vb-ellipsis',
              title: source + ' — ' + label('agents.openHint'),
              onDoubleClick: () => props.openSession(session),
              onKeyDown: event => { if (event.key === 'Enter') props.openSession(session) },
            }, label('tasks.session') + ': ' + props.sessionName(session)) : null,
          ),
          sampleOpen && sample ? h('pre', { className: 'vb-task-brief' }, sampleText || label('tasks.noSample')) : null,
          briefOpen && task.brief ? h('pre', { className: 'vb-task-brief' }, String(task.brief.body || '')) : null,
        )
      }

      function TaskGroup(props) {
        const { group, busy, invoke, sessionName, openSession } = props
        const active = group.tasks.filter(task => task.state === 'watching')
        const history = group.tasks.filter(task => task.state !== 'watching')
        const row = task => h(TaskRow, { key: task.id, task, busy, invoke, sessionName, openSession,
          jump: task === props.target ? props.jump : undefined })
        const title = group.known ? group.label : `${label('tasks.unknownConnection')}: ${group.label}`
        return h(
          'div',
          { className: 'vb-server-group' },
          h(
            'div',
            { className: 'vb-server-head' },
            h(
              'div',
              { className: 'vb-row vb-grow vb-wrap' },
              h('span', { className: 'vb-strong vb-ellipsis', title }, title),
              h('span', { className: 'vb-chip' }, String(group.tasks.length)),
            ),
          ),
          h('div', { className: 'vb-group-body' }, active.map(row),
            history.length ? h(Section, {
              title: label('tasks.history'), count: history.length, defaultOpen: false, alwaysShowActions: true,
              reveal: history.includes(props.target) ? props.jump : undefined,
              actions: h(TrashButton, { title: label('tasks.cleanHistory'),
                disabled: Boolean(busy) || !history.some(task => TASK_TERMINAL_STATES.includes(task.state) && !['pending', 'leased'].includes(task.brief?.state)),
                onClick: () => {
                  if (window.confirm(title + '\n' + label('tasks.confirmHistory'))) invoke('task.cleanHistory', { connection: group.key })
                } }),
            }, history.map(row)) : null,
          ),
        )
      }

      function RuntimePanelBody(props) {
        const { state, error, live, reload } = useBridgeState()
        const { busy, error: actionError, invoke } = useAction(reload, props?.sessionId)
        const useSessions = props?.useSessions
        const sessionSnapshot = useSessions ? useSessions((list) => list) : undefined
        const [serverScans, setServerScans] = React.useState({})
        const [serverScanBusy, setServerScanBusy] = React.useState('')
        if (!state) {
          return h(
            'div',
            { className: 'vb-root' },
            h('div', { className: 'vb-muted' }, error || label('loading')),
            error ? h(Button, { onClick: reload }, label('retry')) : null,
          )
        }
        const connections = state.connections || []
        const runtimes = state.runtimes || []
        const actions = state.actions || []
        const tasks = state.tasks || []
        const jump = stateChannel.taskJump
        const target = jump && Date.now() <= jump.until
          ? tasks.find(task => task.connectionId === jump.connectionId && task.id === jump.id) : undefined
        // A satisfied task no longer samples even when its brief awaits acknowledgement.
        const taskGroups = groupTasks(tasks, connections)
        const agents = state.agents || []
        const caches = state.caches || []
        const setup = state.setup || {}
        const currentSessionId = String(props?.sessionId || '')
        // An MCP session is identified by its token name and session id, never shortened.
        const mcpLabels = new Map()
        for (const agent of agents) {
          if (agent.kind === 'mcp') mcpLabels.set(String(agent.sessionId), agent.name || agent.client || 'MCP')
        }
        for (const session of state.mcp?.sessions ?? []) {
          const name = String(session.label || session.id)
          mcpLabels.set(String(session.id), name)
          mcpLabels.set(name, name)
        }
        const agentLabel = (sessionId) => mcpLabels.get(String(sessionId)) ?? shortId(sessionId)
        const orderedAgents = [...agents].sort((left, right) => {
          const leftCurrent = String(left.sessionId) === currentSessionId ? 1 : 0
          const rightCurrent = String(right.sessionId) === currentSessionId ? 1 : 0
          if (leftCurrent !== rightCurrent) return rightCurrent - leftCurrent
          const leftActive = left.active === false ? 0 : 1
          const rightActive = right.active === false ? 0 : 1
          if (leftActive !== rightActive) return rightActive - leftActive
          return Number(right.lastUsedAt || 0) - Number(left.lastUsedAt || 0)
        })
        const openSshConnections = connections.filter(connection => {
          const host = String(connection.host ?? '').trim().toLowerCase()
          return connection.kind !== 'local' && host && !['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) &&
            !host.endsWith('.localhost') && (connection.sshBackend || 'paramiko') === 'openssh'
        })
        const attention = runtimes.filter(
          (runtime) =>
            runtime.dialog?.status === 'blocked' ||
            runtime.state === 'error' ||
            runtime.pendingHostKey ||
            runtime.state === 'waiting' ||
            runtime.health?.ok === false ||
            (runtime.tunnel && runtime.tunnel.alive === false),
        )
        const storageBytes = caches.reduce((total, cache) => total + (Number(cache.bytes) || 0), 0)
        const openConfig = () => {
          try {
            ctx.layout.selectPanel(PANEL_ID)
          } catch (failure) {
            console.error('virtuoso-bridge: could not open the configuration panel', failure)
          }
        }
        const openSession = (sessionId) => {
          try {
            ctx.get?.('uiWorkspace')?.openSession?.(sessionId)
          } catch (failure) {
            console.error('virtuoso-bridge: could not open the session', failure)
          }
        }
        const scanServer = async (group) => {
          const representative = group.connections.find((item) => item.autoSessions) ?? group.connections[0]
          if (!representative) return
          setServerScanBusy(group.key)
          try {
            const result = await invoke(
              'connection.instances',
              { connection: representative.id, allWorkDirs: true, timeoutSec: 25 },
              {
                onError: (failure) => {
                  setServerScans((current) => ({
                    ...current,
                    [group.key]: { ok: false, error: instanceErrorHint(failure.message), instances: [], scannedAt: Date.now() },
                  }))
                  return true
                },
              },
            )
            if (result) setServerScans((current) => ({ ...current, [group.key]: { ...result, scannedAt: Date.now() } }))
          } finally {
            setServerScanBusy('')
          }
        }
        const sessionName = (sessionId) => {
          const id = String(sessionId)
          const mcpName = mcpLabels.get(id)
          if (mcpName) return mcpName
          const collection = sessionSnapshot?.byId ?? sessionSnapshot?.sessions?.byId
          const row = (Array.isArray(collection) ? collection.find((item) => String(item?.id ?? item?.sessionId) === id) : collection?.[id])
            ?? sessionSnapshot?.items?.find?.((item) => String(item?.id ?? item?.sessionId) === id)
          const title = row?.title ?? row?.displayTitle ?? row?.name ?? row?.label
          if (title) return String(title)
          const fromCwd = pathLeaf(row?.cwd)
          return fromCwd || shortId(id)
        }
        return h(
          'div',
          { className: 'vb-root' },
          h(
            'div',
            { className: 'vb-top' },
            h('span', { className: 'vb-live' }, h('span', { className: `vb-live-dot${live ? '' : ' off'}` }), live ? label('live') : label('polling')),
            h(
              'div',
              { className: 'vb-actions' },
              h(Button, { onClick: openConfig }, label('config.open')),
              h(Button, { onClick: reload, disabled: Boolean(busy), title: label('refresh'), 'aria-label': label('refresh') }, '↻'),
            ),
          ),
          h(ErrorBanner, { message: error || actionError, onRetry: reload }),
          attention.length
            ? h(
                'div',
                { className: 'vb-attention' },
                h(
                  'div',
                  { className: 'vb-grow' },
                  h('div', { className: 'vb-strong' }, attention[0].dialog?.status === 'blocked' ? label('conn.dialogHint') : label('attention.title')),
                  h(
                    'div',
                    { className: 'vb-muted' },
                    attention[0].dialog?.status === 'blocked'
                      ? attention[0].dialog.dialogs?.[0]?.title || label('conn.dialogClickHint')
                      : attention[0].error || attention[0].health?.summary || attention[0].state,
                  ),
                  h(
                    'div',
                    { className: 'vb-attention-actions' },
                    h(
                      Button,
                      {
                        tone: 'primary',
                        disabled: Boolean(busy),
                        onClick: () =>
                          invoke(attention[0].state === 'running' ? 'runtime.stop' : 'runtime.start', {
                            connection: attention[0].connectionId,
                            runtime: attention[0].id,
                            waitMs: 15000,
                          }),
                      },
                      attention[0].state === 'running' ? label('stop') : label('start'),
                    ),
                    h(Button, { onClick: openConfig }, label('config.open')),
                  ),
                ),
              )
            : null,
          setup.installed && !setup.error && !setup.installing
            ? null
            : h(
                Section,
                { title: label('section.setup'), defaultOpen: true },
                h(
                  'div',
                  { className: 'vb-attention' },
                  h(
                    'div',
                    { className: 'vb-grow' },
                    h('div', { className: 'vb-strong' }, setup.error || label('setup.notInstalled')),
                    h('div', { className: 'vb-muted' }, label('setup.openHint')),
                    h(
                      'div',
                      { className: 'vb-attention-actions' },
                      h(Button, { onClick: openConfig }, label('config.open')),
                    ),
                  ),
                ),
              ),
          openSshConnections.length
            ? h('div', { className: 'vb-attention', role: 'status' },
                h('div', { className: 'vb-grow' },
                  h('div', { className: 'vb-strong' }, label('conn.openSshWarning')),
                  h('div', { className: 'vb-wrap' }, openSshConnections.map(c => c.name || c.host).join(', ')),
                  h('div', { className: 'vb-muted' }, label('conn.switchBackend')),
                  h('div', { className: 'vb-attention-actions' }, h(Button, { onClick: openConfig }, label('config.open'))),
                ),
              )
            : null,
          h(
            Section,
            { title: label('section.connections'), count: connections.length, defaultOpen: true },
            connections.length
              ? groupConnections(connections).map((group) =>
                  h(
                    ServerGroup,
                    {
                      key: group.key,
                      group,
                      busy,
                      scanning: serverScanBusy === group.key,
                      runtimes,
                      onScan: () => scanServer(group),
                      onNew: () => requestNewConnection(draftFromServer(group, connections)),
                    },
                    h(
                      'div',
                      { className: 'vb-group-body' },
                      group.connections.flatMap((connection) => {
                  const subs = connection.subInstances ?? []
                  if (!subs.length) {
                    return [
                      h(ConnectionCard, {
                        key: connection.id,
                        connection,
                        runtime: runtimes.find((runtime) => runtime.connectionId === connection.id && !runtime.subInstanceId),
                        busy,
                        invoke,
                        agentLabel,
                      }),
                    ]
                  }
                  return subs.map((sub) => {
                    const name = sub.name || String(sub.workDir || '').replace(/\/+$/, '').split('/').filter(Boolean).at(-1) || 'workdir'
                    const subConnection = {
                      ...connection,
                      name: `${connection.name} / ${name}`,
                      autoSessions: true,
                      remoteWorkDir: sub.workDir,
                      instancePort: sub.instancePort,
                      subInstanceId: sub.id,
                    }
                    return h(ConnectionCard, {
                      key: `${connection.id}:${sub.id}`,
                      connection: subConnection,
                      runtime: runtimes.find((runtime) => runtime.connectionId === connection.id && runtime.subInstanceId === sub.id),
                      subInstanceId: sub.id,
                      busy,
                      invoke,
                      agentLabel,
                    })
                  })
                }),
                serverScans[group.key]
                  ? h(DetectedInstances, {
                      group,
                      scan: serverScans[group.key],
                      busy,
                      scanning: serverScanBusy === group.key,
                      onScan: () => scanServer(group),
                      onAdd: (row) => requestNewConnection(draftFromInstance(group, row, serverScans[group.key], connections)),
                    })
                  : null,
              ),
            ),
          )
              : h('div', { className: 'vb-card flat vb-muted' }, label('conn.empty')),
          ),
          h(
            Section,
            { title: label('section.agents'), count: agents.length, defaultOpen: true },
            agents.length
              ? h(
                  'div',
                  { className: 'vb-card vb-agent-list' },
                  orderedAgents.map((agent) =>
                    h(AgentHistory, {
                      key: agent.sessionId,
                      agent,
                      actions,
                      sessionName,
                      invoke,
                      runtimes,
                      connections,
                      onOpenSession: openSession,
                      current: agent.kind !== 'mcp' && String(agent.sessionId) === currentSessionId,
                    }),
                  ),
                )
              : h('div', { className: 'vb-card flat vb-muted' }, label('agents.empty')),
          ),
          h(
            Section,
            { title: label('section.tasks'), count: tasks.length, defaultOpen: true, reveal: target ? jump : undefined },
            tasks.length
              ? h(
                  'div',
                  { className: 'vb-card vb-task-list' },
                  taskGroups.map(group => h(TaskGroup, { key: group.key, group, busy, invoke, sessionName, openSession, target, jump })),
                )
              : h('div', { className: 'vb-card flat vb-muted' }, label('tasks.empty')),
          ),
          h(
            'div',
            { className: 'vb-storage-summary' },
            h('span', null, `${label('section.storage')}: ${formatBytes(storageBytes)}${state.disk ? ` · ${formatBytes(state.disk.free)} ${label('caches.free')}` : ''}`),
          ),
        )
      }

      function TextField(props) {
        const { label: text, hint, ...rest } = props
        return h(
          'label',
          { className: 'vb-field' },
          h('span', { className: 'vb-label' }, text),
          h('input', { className: 'vb-input', ...rest }),
          hint ? h('span', { className: 'vb-muted' }, hint) : null,
        )
      }

      function SelectField(props) {
        const { label: text, hint, children, ...rest } = props
        return h(
          'label',
          { className: 'vb-field' },
          h('span', { className: 'vb-label' }, text),
          h('select', { className: 'vb-input', ...rest }, children),
          hint ? h('span', { className: 'vb-muted' }, hint) : null,
        )
      }

      function CheckField(props) {
        return h(
          'label',
          { className: 'vb-check' },
          h('input', { type: 'checkbox', checked: props.checked, onChange: props.onChange, disabled: props.disabled }),
          h('span', null, props.children),
        )
      }

      /** A token name that becomes an input on a double click, or through the button a hover reveals. */
      function TokenNameCell(props) {
        const { issued, busy, onRename } = props
        const [editing, setEditing] = React.useState(false)
        const commit = (event) => {
          if (!editing) return
          setEditing(false)
          onRename(event.target.value)
        }
        if (editing) {
          return h('input', {
            className: 'vb-input',
            defaultValue: issued.name || '',
            placeholder: issued.displayName || '',
            autoFocus: true,
            disabled: Boolean(busy),
            onKeyDown: (event) => {
              if (event.key === 'Enter') commit(event)
            },
            onBlur: commit,
          })
        }
        return h(
          'div',
          { className: 'vb-token-name', title: props.title, onDoubleClick: () => setEditing(true) },
          h('span', { className: 'vb-strong vb-ellipsis' }, issued.displayName || issued.id),
          h(
            'button',
            { type: 'button', className: 'vb-btn vb-token-edit', title: label('mcp.edit'), onClick: () => setEditing(true) },
            label('mcp.edit'),
          ),
        )
      }

      function CodexSettings({ issued, busy, configure, children }) {
        const [draft, setDraft] = React.useState(null)
        const [expanded, setExpanded] = React.useState(false)
        const current = issued.codex || { enabled: false }
        const binding = draft || current
        const update = (patch) => setDraft((value) => ({ ...(value || current), ...patch }))
        const executable = binding.executable?.trim() || ''
        const validPath = /^\/(?:.*\/)?codex$/.test(executable) || /^[a-z]:[\\/](?:.*[\\/])?codex\.exe$/i.test(executable)
        const invalid = binding.enabled && executable !== '' && !validPath
        const disabled = Boolean(busy)
        const save = async (codex) => {
          if (disabled || (codex.enabled && invalid)) return
          const result = await configure(issued.id, { codex })
          if (result !== undefined) setDraft(null)
        }
        const commit = () => draft && save({ enabled: true, executable, ...(binding.threadId ? { threadId: binding.threadId } : {}), resume: Boolean(binding.resume) })
        return h('div', {
          className: 'vb-token-wake',
          onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) return commit() },
          onKeyDown: event => {
            if (event.key === 'Escape') setDraft(null)
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing && event.target.tagName === 'INPUT') {
              event.preventDefault()
              return commit()
            }
          },
        },
          h('select', { className: 'vb-input', 'aria-label': label('mcp.wakeMethod') + ': ' + (issued.name || issued.id), disabled,
              value: binding.enabled ? 'codex' : 'mcp',
              onChange: event => {
                if (event.target.value === 'codex') {
                  setExpanded(true)
                  update({ enabled: true })
                  return save({ enabled: true, executable: '', resume: false })
                }
                if (current.enabled) return save({ enabled: false })
                setDraft(null)
              },
            }, h('option', { value: 'mcp' }, label('mcp.only')), h('option', { value: 'codex' }, '+ Codex')),
          children,
          binding.enabled ? h('div', { className: 'vb-token-activity' },
            h('button', { type: 'button', className: 'vb-token-activity-head', 'aria-expanded': expanded,
              onClick: () => setExpanded(!expanded) }, (expanded ? '▾ ' : '▸ ') + label('mcp.codexSettings') + (draft ? ' *' : '')),
            expanded ? h('div', { className: 'vb-token-activity-body vb-grid one' },
              h('div', { className: 'vb-muted' }, label('mcp.codexHint')),
              h(TextField, { label: label('mcp.codexPath'), disabled, value: binding.executable || '', spellCheck: false,
                onChange: (event) => update({ executable: event.target.value }) }),
              current.threadId ? h(CheckField, { checked: !binding.threadId, disabled,
                onChange: event => update({ threadId: event.target.checked ? undefined : current.threadId }) }, label('mcp.codexLegacy')) : null,
              h(CheckField, { checked: Boolean(binding.resume), disabled, onChange: (event) => update({ resume: event.target.checked }) }, label('mcp.codexResume')),
              draft ? h('div', { className: 'vb-muted' }, label(invalid ? 'mcp.codexInvalid' : 'mcp.codexDraft')) : null,
            ) : null,
          ) : null,
        )
      }

      /** The sessions a token opened, folded away so that a token stays one line. */
      function TokenActivities(props) {
        const { sessions, busy, onClose } = props
        const [open, setOpen] = React.useState(false)
        return h(
          'div',
          { className: 'vb-token-activity' },
          h(
            'button',
            {
              type: 'button',
              className: 'vb-token-activity-head',
              'aria-expanded': open,
              onClick: () => setOpen((value) => !value),
            },
            h('span', { className: 'vb-history-chevron', 'aria-hidden': true }, open ? '▾' : '▸'),
            h('span', null, `${label('mcp.activities')} (${sessions.length})`),
          ),
          open
            ? h(
                'div',
                { className: 'vb-token-activity-body' },
                sessions.map((session) =>
                  h(
                    'div',
                    { className: 'vb-row vb-between vb-wrap', key: session.id },
                    h(
                      'div',
                      { className: 'vb-row vb-grow vb-wrap' },
                      h('span', { className: 'vb-mono vb-muted' }, session.label || session.id),
                      h('span', { className: 'vb-strong' }, (session.client && session.client.name) || label('mcp.client')),
                      session.client && session.client.version ? h('span', { className: 'vb-muted' }, session.client.version) : null,
                      h('span', { className: 'vb-muted' }, label('mcp.calls') + ': ' + session.calls),
                      h('span', { className: 'vb-muted' }, label('mcp.lastSeen') + ': ' + new Date(session.lastSeenAt).toLocaleTimeString()),
                      session.delivery
                        ? h('span', { className: 'vb-chip' }, label('mcp.delivery') + ': ' + label('mcp.delivery.' + session.delivery))
                        : null,
                    ),
                    h(Button, { disabled: Boolean(busy), onClick: () => onClose(session.id) }, label('mcp.close')),
                  ),
                ),
              )
            : null,
        )
      }

      function InstanceList(props) {
        const rows = props.rows || []
        if (props.loading) return h('div', { className: 'vb-muted' }, label('instances.loading'))
        if (!rows.length) return h('div', { className: 'vb-muted' }, props.emptyLabel || label('instances.empty'))
        return h(
          'div',
          { className: 'vb-instance-list' },
          rows.map((row) => {
            const match = props.scopeWorkDir ? sameRemotePath(row.work_dir, props.scopeWorkDir) : false
            const owner = props.ownerOf ? props.ownerOf(row) : null
            const selected = Number(props.currentPort) > 0 && Number(props.currentPort) === Number(row.port)
            const key = `${row.port}:${row.instance || row.work_dir || row.pid}`
            return h(
              'div',
              { className: `vb-instance-row${match ? ' match' : ''}${selected ? ' selected' : ''}`, key },
              h(
                'div',
                { className: 'vb-row vb-grow vb-wrap' },
                h('span', { className: 'vb-mono vb-strong' }, `:${row.port}`),
                row.pid !== undefined ? h('span', { className: 'vb-mono vb-muted' }, `pid ${row.pid}`) : null,
                row.work_dir ? h('span', { className: 'vb-mono vb-muted vb-ellipsis', title: row.work_dir }, row.work_dir) : null,
                match ? h('span', { className: 'vb-chip ok' }, label('instances.match')) : null,
                owner ? h('span', { className: 'vb-chip' }, `${label('instances.ownedBy')} ${owner.name}`) : null,
                selected ? h('span', { className: 'vb-chip' }, label('instances.selected')) : null,
              ),
              h(
                'div',
                { className: 'vb-actions' },
                props.onUse
                  ? h(
                      Button,
                      {
                        disabled: Boolean(props.busy) || (selected && (!props.scopeWorkDir || match)),
                        onClick: () => props.onUse(row),
                      },
                      props.useLabel || label('instances.use'),
                    )
                  : null,
                props.onAdd && !owner
                  ? h(Button, { tone: 'primary', disabled: Boolean(props.busy), onClick: () => props.onAdd(row) }, label('instances.addConnection'))
                  : null,
              ),
            )
          }),
        )
      }

      function ServerGroup(props) {
        const [open, setOpen] = React.useState(true)
        return h('div', { className: 'vb-server-group' },
          h(ServerGroupHeader, { ...props, open, toggle: () => setOpen(value => !value),
            onScan: () => { setOpen(true); props.onScan() } }),
          open ? props.children : null,
        )
      }

      function ServerGroupHeader(props) {
        const { group, busy, scanning, onScan, onNew, runtimes } = props
        const running = (runtimes || []).filter(
          (runtime) => runtime.state === 'running' && group.connections.some((connection) => connection.id === runtime.connectionId),
        ).length
        const auto = group.connections.some((connection) => connection.autoSessions || (connection.subInstances ?? []).length)
        return h(
          'div',
          { className: 'vb-server-head' },
          h(
            'button',
            { type: 'button', className: 'vb-section-fold vb-wrap', 'aria-expanded': props.open, onClick: props.toggle },
            h('span', { className: 'vb-chevron', 'aria-hidden': true }),
            h('span', { className: 'vb-strong vb-mono vb-ellipsis', title: group.label }, group.label),
            h('span', { className: 'vb-chip' }, `${group.connections.length} ${label('conn.serverConnections')}`),
            running ? h('span', { className: 'vb-chip ok' }, `${running} ${label('state.running')}`) : null,
            auto ? h('span', { className: 'vb-chip' }, label('conn.autoBadge')) : null,
          ),
          h(
            'div',
            { className: 'vb-actions' },
            auto
              ? h(Button, { disabled: Boolean(busy) || Boolean(scanning), onClick: onScan }, scanning ? label('instances.scanning') : label('conn.detectSessions'))
              : null,
            h(Button, { disabled: Boolean(busy), onClick: onNew, title: label('conn.newOnServer') }, label('conn.new')),
          ),
        )
      }

      function DetectedInstances(props) {
        const { group, scan, busy, scanning, onScan, onAdd } = props
        if (!scan) return null
        const ownerOf = (row) => instanceOwner(group.connections, row)
        const rows = scan.instances || []
        const unclaimed = rows.filter((row) => !ownerOf(row))
        return h(
          'div',
          { className: 'vb-card flat vb-detected' },
          h(
            'div',
            { className: 'vb-row vb-between vb-wrap' },
            h(
              'div',
              { className: 'vb-grow' },
              h('div', { className: 'vb-strong' }, label('instances.detectedTitle')),
              h(
                'div',
                { className: 'vb-muted' },
                scan.error ? `${label('instances.failed')}: ${scan.error}` : label('instances.detectedHint'),
              ),
            ),
            h(
              'div',
              { className: 'vb-actions' },
              h(Button, { disabled: Boolean(busy) || Boolean(scanning), onClick: onScan }, scanning ? label('instances.scanning') : label('instances.refresh')),
            ),
          ),
          scan.error
            ? null
            : rows.length
              ? h(InstanceList, { rows, ownerOf, busy, onAdd })
              : h('div', { className: 'vb-muted' }, label('instances.empty')),
          !scan.error && rows.length && !unclaimed.length ? h('div', { className: 'vb-muted' }, label('instances.allConfigured')) : null,
          scan.setupPath
            ? h('div', { className: 'vb-muted' }, `${label('instances.setupHint')} `, h('code', { className: 'vb-code' }, scan.setupPath))
            : null,
        )
      }

      function ConnectionEditor(props) {
        const { draft, setDraft, onSave, onCancel, busy, hasSecret } = props
        const update = (key) => (event) => setDraft({ ...draft, [key]: event.target.value })
        const autoSessions = Boolean(draft.autoSessions)
        const subInstances = Array.isArray(draft.subInstances) ? draft.subInstances : []
        const addSubInstance = () => {
          const id = `sub_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
          setDraft({
            ...draft,
            subInstances: [...subInstances, { id, name: '', workDir: '', autoSessions: true }],
          })
        }
        const updateSubInstance = (id, key) => (event) => {
          setDraft({
            ...draft,
            subInstances: subInstances.map((item) => (item.id === id ? { ...item, [key]: event.target.value } : item)),
          })
        }
        const removeSubInstance = (id) => {
          setDraft({ ...draft, subInstances: subInstances.filter((item) => item.id !== id) })
        }
        const [derivePort, setDerivePort] = React.useState(!autoSessions && (draft.port === '' || draft.port === undefined))
        const toggleAutoSessions = (event) => {
          const next = event.target.checked
          setDraft({
            ...draft,
            autoSessions: next,
            port: next ? undefined : draft.port,
            instancePort: next ? draft.instancePort : undefined,
          })
          if (next) setDerivePort(false)
        }
        return h(
          'div',
          { className: 'vb-card', id: 'vb-connection-editor' },
          h(
            'div',
            { className: 'vb-grid' },
            h(TextField, { label: label('conn.name'), value: draft.name, onChange: update('name'), placeholder: 'lab-virtuoso' }),
            h(TextField, { label: label('conn.host'), value: draft.host, onChange: update('host'), placeholder: 'gpu01.example.com' }),
            h(TextField, { label: label('conn.user'), value: draft.user || '', onChange: update('user'), placeholder: 'designer' }),
            h(TextField, { label: label('conn.sshPort'), value: draft.sshPort ?? 22, onChange: update('sshPort'), inputMode: 'numeric' }),
            h(CheckField, { checked: autoSessions, onChange: toggleAutoSessions }, label('conn.autoSessions')),
            autoSessions
              ? h(TextField, { label: label('conn.instancePort'), value: draft.instancePort ?? '', onChange: update('instancePort'), inputMode: 'numeric', hint: label('conn.instancePortHint'), placeholder: 'optional' })
              : h(TextField, { label: label('conn.port'), value: draft.port ?? '', onChange: update('port'), inputMode: 'numeric', hint: label('conn.portHint'), placeholder: 'auto from SSH user', disabled: derivePort }),
            autoSessions
              ? h(TextField, { label: label('conn.remoteWorkDir'), value: draft.remoteWorkDir || '', onChange: update('remoteWorkDir'), hint: label('conn.remoteWorkDirHint'), placeholder: '/projects/example' })
              : h(CheckField, { checked: derivePort, onChange: (event) => { setDerivePort(event.target.checked); if (event.target.checked) setDraft({ ...draft, port: '' }) } }, label('conn.portAuto')),
            autoSessions
              ? h(TextField, { label: label('conn.daemonSetup'), value: draft.daemonSetup || '', onChange: update('daemonSetup'), hint: label('conn.daemonSetupHint'), placeholder: '/opt/virtuoso-bridge/v1/virtuoso_setup.il' })
              : null,
          ),
          autoSessions
            ? h(
                'div',
                { className: 'vb-card flat vb-draft-discovery' },
                h(
                  'div',
                  { className: 'vb-row vb-between vb-wrap' },
                  h(
                    'div',
                    { className: 'vb-grow' },
                    h('div', { className: 'vb-strong' }, label('instances.title')),
                    h('div', { className: 'vb-muted' }, label('instances.draftHint')),
                  ),
                  h(
                    Button,
                    {
                      disabled: Boolean(busy) || Boolean(props.draftInstanceBusy) || !draft.host,
                      onClick: () => props.onDiscoverInstances?.(),
                    },
                    props.draftInstanceBusy ? label('instances.loading') : label('instances.discover'),
                  ),
                ),
                props.draftInstances?.error
                  ? h('div', { className: 'vb-error' }, `${label('instances.failed')}: ${props.draftInstances.error}`)
                  : null,
                props.draftInstances
                  ? h(InstanceList, {
                      rows: props.draftInstances.instances,
                      scopeWorkDir: draft.remoteWorkDir,
                      currentPort: Number(draft.instancePort) || 0,
                      busy: Boolean(busy) || Boolean(props.draftInstanceBusy),
                      ownerOf: props.draftOwnerOf,
                      onUse: (row) => props.onUseDraftInstance?.(row),
                      emptyLabel: label('instances.empty'),
                    })
                  : null,
                props.draftInstances?.setupPath
                  ? h(
                      'div',
                      { className: 'vb-muted' },
                      `${label('instances.setupHint')} `,
                      h('code', { className: 'vb-code' }, props.draftInstances.setupPath),
                    )
                  : null,
              )
            : null,
          h(
            'details',
            { className: 'vb-advanced' },
            h('summary', null, label('conn.advancedNetwork')),
            h(
              'div',
              { className: 'vb-grid' },
              h(TextField, { label: label('conn.localPort'), value: draft.localPort ?? '', onChange: update('localPort'), inputMode: 'numeric', placeholder: 'optional' }),
              h(TextField, { label: label('conn.jumpHost'), value: draft.jumpHost || '', onChange: update('jumpHost'), placeholder: 'optional' }),
              h(TextField, { label: label('conn.jumpUser'), value: draft.jumpUser || '', onChange: update('jumpUser'), placeholder: 'optional' }),
              h(TextField, { label: label('conn.remoteScratchRoot'), value: draft.remoteScratchRoot || '', onChange: update('remoteScratchRoot'), hint: label('conn.remoteScratchRootHint'), placeholder: 'optional' }),
              h(TextField, { label: label('conn.sshProxy'), value: draft.sshProxy || '', onChange: update('sshProxy'), hint: label('conn.sshProxyHint'), placeholder: 'socks5://127.0.0.1:10800' }),
              h(TextField, { label: label('conn.sshMaxSessions'), value: draft.sshMaxSessions ?? '', onChange: update('sshMaxSessions'), inputMode: 'numeric', placeholder: 'optional' }),
            ),
          ),
          h(
            'details',
            { className: 'vb-advanced' },
            h('summary', null, label('conn.advancedRoles')),
            h(
              'div',
              { className: 'vb-grid' },
              h(TextField, { label: label('conn.daemonHost'), value: draft.daemonHost || '', onChange: update('daemonHost'), placeholder: 'optional role override' }),
              h(TextField, { label: label('conn.deployHost'), value: draft.deployHost || '', onChange: update('deployHost'), placeholder: 'optional role override' }),
              h(TextField, { label: label('conn.guiHost'), value: draft.guiHost || '', onChange: update('guiHost'), placeholder: 'optional role override' }),
              h(TextField, { label: label('conn.spectreHost'), value: draft.spectreHost || '', onChange: update('spectreHost'), placeholder: 'optional' }),
              h(TextField, { label: label('conn.clientId'), value: draft.clientId || '', onChange: update('clientId'), placeholder: 'optional' }),
              h(SelectField, { label: label('conn.backend'), value: draft.sshBackend || 'paramiko', onChange: update('sshBackend'), hint: label('conn.brokerHint') },
                h('option', { value: 'openssh' }, 'openssh'),
                h('option', { value: 'paramiko' }, 'paramiko'),
              ),
              h(SelectField, { label: label('conn.envShell'), value: draft.envShell || 'auto', onChange: update('envShell'), hint: label('conn.envShellHint') },
                h('option', { value: 'auto' }, label('conn.envShell.auto')),
                h('option', { value: 'csh' }, 'csh'),
                h('option', { value: 'sh' }, 'sh'),
              ),
              h(TextField, { label: label('conn.cadenceEnvScript'), value: draft.cadenceEnvScript || '', onChange: update('cadenceEnvScript'), hint: label('conn.cadenceEnvScriptHint'), placeholder: '/site/cadence/setup.csh' }),
              h(TextField, { label: label('conn.identityFile'), value: draft.identityFile || '', onChange: update('identityFile'), hint: label('conn.identityHint'), placeholder: 'C:\\Users\\me\\.ssh\\id_ed25519' }),
              h(TextField, { label: label('conn.notes'), value: draft.notes || '', onChange: update('notes') }),
            ),
          ),
          h(
            'details',
            { className: 'vb-advanced' },
            h('summary', null, label('conn.subInstances')),
            h(
              'div',
              { className: 'vb-field' },
              h(
                'div',
                { className: 'vb-row vb-between vb-wrap' },
                h('span', { className: 'vb-label' }, label('conn.subInstances')),
                h(Button, { disabled: Boolean(busy), onClick: addSubInstance }, label('conn.addSub')),
              ),
              subInstances.length
                ? h(
                    'div',
                    { className: 'vb-card flat' },
                    subInstances.map((sub) =>
                      h(
                        'div',
                        { className: 'vb-grid', key: sub.id },
                        h(TextField, { label: label('conn.subName'), value: sub.name || '', onChange: updateSubInstance(sub.id, 'name'), placeholder: 'project-a' }),
                        h(TextField, { label: label('conn.subWorkDir'), value: sub.workDir || '', onChange: updateSubInstance(sub.id, 'workDir'), placeholder: '/projects/project-a' }),
                        h(Button, { tone: 'danger', disabled: Boolean(busy), onClick: () => removeSubInstance(sub.id) }, label('conn.removeSub')),
                      ),
                    ),
                  )
                : h('div', { className: 'vb-muted' }, label('conn.noSubInstances')),
              h('div', { className: 'vb-muted' }, label('conn.subInstancesHint')),
            ),
          ),
          autoSessions ? h('div', { className: 'vb-muted' }, label('conn.autoSessionsHint')) : null,
          h(
            'div',
            { className: 'vb-row vb-wrap' },
            h(Button, { disabled: Boolean(busy) || !draft.cadenceEnvScript || !draft.id, onClick: () => props.onDetectShell?.(draft) }, label('conn.detectShell')),
            draft.detectedShell
              ? h('span', { className: 'vb-chip' }, `${label('conn.detectedShell')}: ${draft.detectedShell}`)
              : null,
            props.detectMessage ? h('span', { className: 'vb-error' }, props.detectMessage) : null,
          ),
          h(
            'details',
            { className: 'vb-advanced' },
            h('summary', null, label('conn.token')),
            h(
              'div',
              { className: 'vb-field' },
              h('span', { className: 'vb-label' }, label('conn.token')),
              h('input', {
                className: 'vb-input',
                type: 'password',
                autoComplete: 'off',
                value: props.token,
                placeholder: hasSecret ? label('conn.tokenStored') : '',
                onChange: (event) => props.setToken(event.target.value),
              }),
              h('span', { className: 'vb-muted' }, label('conn.tokenHint')),
              hasSecret
                ? h(CheckField, { checked: props.clearToken, onChange: (event) => props.setClearToken(event.target.checked) }, label('conn.clearToken'))
                : null,
            ),
          ),
          h(
            'div',
            { className: 'vb-actions' },
            h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: onSave }, busy ? label('saving') : label('save')),
            h(Button, { onClick: onCancel, disabled: Boolean(busy) }, label('cancel')),
          ),
        )
      }

      function ConfigPage() {
        const { state, error, reload } = useBridgeState()
        const { busy, error: actionError, invoke } = useAction(reload)
        const [draft, setDraft] = React.useState(null)
        const [editing, setEditing] = React.useState(null)
        const [token, setToken] = React.useState('')
        const [mcpSecrets, setMcpSecrets] = React.useState({})
        const [mcpUnstored, setMcpUnstored] = React.useState({})
        const [mcpCopied, setMcpCopied] = React.useState('')
        const [clearToken, setClearToken] = React.useState(false)
        const [diagnosis, setDiagnosis] = React.useState(null)
        const [installPrompt, setInstallPrompt] = React.useState(null)
        const [detectMessage, setDetectMessage] = React.useState('')
        const [instanceResults, setInstanceResults] = React.useState({})
        const [instanceBusy, setInstanceBusy] = React.useState('')
        const [draftInstances, setDraftInstances] = React.useState(null)
        const [draftInstanceBusy, setDraftInstanceBusy] = React.useState(false)
        const [serverScans, setServerScans] = React.useState({})
        const [serverScanBusy, setServerScanBusy] = React.useState('')
        const [startErrors, setStartErrors] = React.useState({})
        const ambiguousSeen = React.useRef(new Set())
        const [deployResults, setDeployResults] = React.useState({})
        const [deployBusy, setDeployBusy] = React.useState('')
        const [testResults, setTestResults] = React.useState({})
        const [conflict, setConflict] = React.useState(null)
        const workspacePicker = ctx.get?.('uiWorkspace')
        React.useEffect(() => {
          if (!state || draft) return
          setDraft({
            source: { ...state.settings.source },
            pythonPath: state.settings.pythonPath,
            autoInstall: Boolean(state.settings.autoInstall),
            dshExposure: state.settings.dshExposure || 'hybrid',
            blockGoalWhileWatching: state.settings.blockGoalWhileWatching !== false,
            autoStart: [...(state.settings.autoStart || [])],
            defaultConnection: state.settings.defaultConnection || '',
            logToCiw: Boolean(state.settings.logToCiw),
            ciwReport: state.settings.ciwReport !== false,
            maxScripts: state.settings.maxScripts,
            cacheDir: state.settings.cacheDir || '',
            installSshExtra: state.settings.installSshExtra !== false,
            defaultRemoteScratchRoot: state.settings.defaultRemoteScratchRoot || '',
          })
        }, [state, draft])
        React.useEffect(() => {
          // The right-sidebar panel can ask for a prefilled editor even when
          // this page mounts after the click (its pending draft lives here).
          const apply = (next) => {
            if (!next) return
            setEditing(next)
            setToken('')
            setClearToken(false)
            setDetectMessage('')
            setDraftInstances(null)
            focusEditor()
          }
          if (newConnectionRequests.draft) apply(takeNewConnectionRequest())
          newConnectionRequests.listeners.add(apply)
          return () => newConnectionRequests.listeners.delete(apply)
        }, [])
        React.useEffect(() => {
          // A start whose wait budget expired returns "pending"; the discovery
          // failure arrives later over the state stream. Open the chooser then.
          if (!state || !draft) return
          watchAmbiguousStartErrors()
        }, [state, draft])
        if (!state || !draft) {
          return h(
            'div',
            { className: 'vb-root vb-settings' },
            h('div', { className: 'vb-muted' }, error || label('loading')),
            error ? h(Button, { onClick: reload }, label('retry')) : null,
          )
        }
        const setup = state.setup || {}
        const connections = state.connections || []
        const caches = state.caches || []
        const mcp = state.mcp || {}
        const mcpTokens = mcp.tokens || []
        const setMcp = async (patch) => { await invoke('mcp.configure', patch) }
        const createMcpToken = async () => {
          const result = await invoke('mcp.token.create', {})
          if (result?.token) setMcpSecrets((current) => ({ ...current, [result.id]: result.token }))
        }
        const configureMcpToken = (id, patch) => invoke('mcp.token.configure', { id, ...patch })
        const forgetMcpSecret = (id) => {
          setMcpSecrets((current) => { const next = { ...current }; delete next[id]; return next })
          setMcpUnstored((current) => { const next = { ...current }; delete next[id]; return next })
        }
        const showMcpSecret = async (id) => {
          const result = await invoke('mcp.token.reveal', { id })
          if (result?.token) setMcpSecrets((current) => ({ ...current, [id]: result.token }))
          // A secret the service no longer holds is a dead end: offer a new one instead.
          else setMcpUnstored((current) => ({ ...current, [id]: true }))
        }
        const reissueMcpSecret = async (id) => {
          const result = await invoke('mcp.token.reissue', { id })
          if (!result?.token) return
          setMcpSecrets((current) => ({ ...current, [id]: result.token }))
          setMcpUnstored((current) => { const next = { ...current }; delete next[id]; return next })
        }
        const revokeMcpToken = async (id) => {
          await invoke('mcp.token.revoke', { id })
          forgetMcpSecret(id)
        }
        const closeMcpSession = async (id) => { await invoke('mcp.sessions.close', { id }) }
        const mcpConfigFor = (secret) =>
          JSON.stringify(
            {
              mcpServers: {
                'vbridge-dsh': {
                  type: 'http',
                  url: mcp.endpoint,
                  headers: { Authorization: 'Bearer ' + (secret || '<token>') },
                },
              },
            },
            null,
            2,
          )
        const copyMcp = (key, text) => {
          navigator.clipboard?.writeText(text)
          setMcpCopied(key)
          setTimeout(() => setMcpCopied((current) => (current === key ? '' : current)), 1500)
        }
        const updateSource = (key) => (event) => setDraft({ ...draft, source: { ...draft.source, [key]: event.target.value } })
        const updateDraft = (key) => (event) => setDraft({ ...draft, [key]: event.target.value })
        const toggleAutoStart = (connectionId) => async (event) => {
          const next = new Set(draft.autoStart)
          if (event.target.checked) next.add(connectionId)
          else next.delete(connectionId)
          const autoStart = [...next]
          setDraft({ ...draft, autoStart })
          await invoke('setup.configure', { settings: { autoStart } })
        }
        const saveSettings = async () => {
          await invoke('setup.configure', { settings: draft })
        }
        const saveSource = async () => {
          await invoke('setup.configure', { settings: { source: draft.source, pythonPath: draft.pythonPath } })
        }
        const runInstall = async (confirm = false, recreate = false) => {
          await invoke('setup.configure', { settings: { source: draft.source, pythonPath: draft.pythonPath } }).catch(() => {})
          const result = await invoke('setup.install', { confirm, recreate })
          if (result?.needsConfirmation) setInstallPrompt({ ...result, recreate })
          else setInstallPrompt(null)
        }
        const runUpdate = async (confirm = false) => {
          await invoke('setup.configure', { settings: { source: draft.source, pythonPath: draft.pythonPath } }).catch(() => {})
          const result = await invoke('setup.update', { confirm })
          if (result?.needsConfirmation) setInstallPrompt(result)
          else setInstallPrompt(null)
        }
        const browseCacheDir = async () => {
          try {
            const chosen = await workspacePicker?.pickDirectory?.()
            if (chosen) setDraft({ ...draft, cacheDir: chosen })
          } catch (failure) {
            // The directory picker is optional; the text field remains usable.
          }
        }
        const detectShell = async (connection) => {
          const saved = await invoke('connection.save', { connection })
          if (!saved) return undefined
          const result = await invoke('connection.detect_shell', { connection: saved.id })
          if (result?.detection?.recommended) {
            setDetectMessage('')
            setEditing((current) =>
              current?.id === saved.id
                ? { ...current, detectedShell: result.detection.recommended, detectedAt: Date.now(), detectedScript: current.cadenceEnvScript }
                : current,
            )
          } else {
            setDetectMessage(result?.detection?.reason || 'shell detection found no Virtuoso environment')
          }
          return result
        }
        // A function declaration (not a const) because the mount effect above
        // runs even on a render that returned before the draft was loaded.
        function focusEditor() {
          if (typeof window === 'undefined') return
          const scroll = () => {
            const editor = document.getElementById('vb-connection-editor')
            if (!editor) return false
            editor.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
            return true
          }
          // The editor can mount one render after a pending draft request.
          window.requestAnimationFrame(() => {
            if (!scroll()) window.setTimeout(scroll, 150)
          })
        }
        const beginNew = () => {
          setEditing(newConnectionDraft())
          setToken('')
          setClearToken(false)
          setDetectMessage('')
          setDraftInstances(null)
          focusEditor()
        }
        const beginEdit = (connection) => {
          setEditing({ ...connection, port: connection.port ?? '', sshPort: connection.sshPort ?? 22, localPort: connection.localPort ?? '' })
          setToken('')
          setClearToken(false)
          setDetectMessage('')
          setDraftInstances(null)
          focusEditor()
        }
        const saveConnection = async () => {
          if (!editing) return
          const secret = token ? { daemonToken: token } : clearToken ? { daemonToken: null } : undefined
          const result = await invoke('connection.save', { connection: editing, secret })
          if (result) {
            setEditing(null)
            setToken('')
            setClearToken(false)
            setDraftInstances(null)
          }
        }
        const removeConnection = async (connection) => {
          if (!window.confirm(`${label('conn.deleteConfirm')}\n${connection.name}`)) return
          await invoke('connection.delete', { connection: connection.id })
          if (editing?.id === connection.id) setEditing(null)
        }
        const runDiagnosis = async () => {
          const result = await invoke('setup.diagnose', {})
          if (result?.diagnosis) setDiagnosis(result.diagnosis)
        }
        const instanceKeyFor = (connection, subInstanceId) =>
          subInstanceId ? `${connection.id}:${subInstanceId}` : connection.id
        const discoverInstances = async (connection, options = {}) => {
          const key = instanceKeyFor(connection, options.subInstanceId)
          setInstanceBusy(key)
          try {
            const result = await invoke(
              'connection.instances',
              {
                connection: connection.id,
                subInstance: options.subInstanceId,
                allWorkDirs: options.allWorkDirs === true,
                timeoutSec: 25,
              },
              {
                onError: (failure) => {
                  setInstanceResults((current) => ({
                    ...current,
                    [key]: {
                      ok: false,
                      error: instanceErrorHint(failure.message),
                      instances: [],
                      allWorkDirs: options.allWorkDirs === true,
                      scannedAt: Date.now(),
                    },
                  }))
                  return true
                },
              },
            )
            if (result) setInstanceResults((current) => ({ ...current, [key]: { ...result, scannedAt: Date.now() } }))
          } finally {
            setInstanceBusy('')
          }
        }
        const useInstance = async (connection, row, options = {}) => {
          const key = instanceKeyFor(connection, options.subInstanceId)
          const result = await invoke(
            'connection.select_instance',
            {
              connection: connection.id,
              subInstance: options.subInstanceId,
              port: row.port,
              workDir: row.work_dir,
              waitMs: 250,
            },
            {
              timeoutMs: 120_000,
              onError: (failure) => {
                setStartErrors((current) => ({ ...current, [key]: instanceErrorHint(failure.message) }))
                return true
              },
            },
          )
          if (result) {
            setInstanceResults((current) => ({
              ...current,
              [key]: { ...(current[key] ?? {}), selected: row, instances: current[key]?.instances ?? [row] },
            }))
            setStartErrors((current) => {
              const next = { ...current }
              delete next[key]
              return next
            })
            clearAmbiguousSeen(connection.id)
          }
        }
        const startConnection = async (connection) => {
          const result = await invoke(
            'runtime.start',
            { connection: connection.id, waitMs: 15000 },
            {
              onError: (failure) => {
                if (/automatic-session discovery found/i.test(String(failure?.message || ''))) {
                  setStartErrors((current) => ({ ...current, [connection.id]: instanceErrorHint(failure.message) }))
                  discoverInstances(connection, { allWorkDirs: true })
                  return true
                }
                return false
              },
            },
          )
          if (result) {
            setStartErrors((current) => {
              const next = { ...current }
              delete next[connection.id]
              return next
            })
            clearAmbiguousSeen(connection.id)
          }
        }
        function clearAmbiguousSeen(connectionId) {
          for (const key of [...ambiguousSeen.current]) {
            if (String(key).startsWith(`${connectionId}|`)) ambiguousSeen.current.delete(key)
          }
        }
        // Hoisted so the state-stream effect above can call it. That effect only
        // runs after a render with state and draft loaded, so the const handlers
        // referenced here are initialized.
        function watchAmbiguousStartErrors() {
          for (const runtime of state.runtimes || []) {
            if (runtime.state !== 'error' || runtime.subInstanceId) continue
            const message = String(runtime.error || '')
            if (!/automatic-session discovery found/i.test(message)) continue
            const key = `${runtime.connectionId}|${message}`
            if (ambiguousSeen.current.has(key)) continue
            ambiguousSeen.current.add(key)
            const connection = connections.find((item) => item.id === runtime.connectionId)
            if (!connection?.autoSessions) continue
            setStartErrors((current) => ({ ...current, [connection.id]: message }))
            discoverInstances(connection, { allWorkDirs: true })
          }
        }
        const scanServer = async (group) => {
          const representative = group.connections.find((item) => item.autoSessions) ?? group.connections[0]
          if (!representative) return
          setServerScanBusy(group.key)
          try {
            const result = await invoke(
              'connection.instances',
              { connection: representative.id, allWorkDirs: true, timeoutSec: 25 },
              {
                onError: (failure) => {
                  setServerScans((current) => ({
                    ...current,
                    [group.key]: { ok: false, error: instanceErrorHint(failure.message), instances: [], scannedAt: Date.now() },
                  }))
                  return true
                },
              },
            )
            if (result) setServerScans((current) => ({ ...current, [group.key]: { ...result, scannedAt: Date.now() } }))
          } finally {
            setServerScanBusy('')
          }
        }
        const beginNewOnServer = (group) => {
          setEditing(draftFromServer(group, connections))
          setToken('')
          setClearToken(false)
          setDetectMessage('')
          setDraftInstances(null)
          focusEditor()
        }
        const beginNewFromInstance = (group, row, scan) => {
          setEditing(draftFromInstance(group, row, scan, connections))
          setToken('')
          setClearToken(false)
          setDetectMessage('')
          setDraftInstances(null)
          focusEditor()
        }
        const discoverDraftInstances = async () => {
          if (!editing) return
          setDraftInstanceBusy(true)
          try {
            const result = await invoke(
              'connection.instances',
              { connection: editing, allWorkDirs: true, timeoutSec: 25 },
              {
                onError: (failure) => {
                  setDraftInstances({ ok: false, error: instanceErrorHint(failure.message), instances: [], scannedAt: Date.now() })
                  return true
                },
              },
            )
            if (result) setDraftInstances({ ...result, scannedAt: Date.now() })
          } finally {
            setDraftInstanceBusy(false)
          }
        }
        const useDraftInstance = (row) => {
          setEditing((current) => {
            if (!current) return current
            const leaf = workDirLeaf(row?.work_dir)
            return {
              ...current,
              autoSessions: true,
              remoteWorkDir: String(row?.work_dir || current.remoteWorkDir || ''),
              instancePort: String(row?.port || ''),
              name: current.name || leaf || current.host || '',
              daemonSetup: current.daemonSetup || draftInstances?.setupPath || '',
            }
          })
          setDraftInstances((current) => (current ? { ...current, selected: row } : current))
        }
        const testConnection = async (connection) => {
          setTestResults(current => ({ ...current, [connection.id]: null }))
          const result = await invoke('connection.test', { connection: connection.id, resetBroker: true })
          if (result) setTestResults((current) => ({ ...current, [connection.id]: result }))
        }
        const deployDaemon = async (connection, replace = false) => {
          setDeployBusy(connection.id)
          try {
            const result = await invoke(
              'connection.deploy',
              { connection: connection.id, replace },
              {
                onError: (failure) => {
                  if (replace) return false
                  if (!/bundle differs|replace-setup|differs from|already exists/i.test(String(failure?.message || ''))) return false
                  const current = (state.runtimes || []).find((runtime) => runtime.connectionId === connection.id && !runtime.subInstanceId)
                  setConflict({
                    connectionId: connection.id,
                    connectionName: connection.name,
                    message: String(failure.message || ''),
                    localVersion: setup.venv?.package?.version || state.pluginVersion || '',
                    remoteVersion: current?.daemon?.version || connection.daemon?.version || '',
                  })
                  return true
                },
              },
            )
            if (result) {
              setDeployResults((current) => ({ ...current, [connection.id]: result }))
              setConflict((current) => (current?.connectionId === connection.id ? null : current))
            }
          } finally {
            setDeployBusy('')
          }
        }
        const copyDeployLine = async (line) => {
          try {
            await navigator.clipboard.writeText(line)
          } catch {
            // Clipboard access is optional.
          }
        }
        const renderTestResult = (result, id) => {
          if (!result) return null
          const checks = result.checks || {}
          const rows = []
          const addRow = (key, labelText, ok, detail, hint) => {
            rows.push(
              h(
                'div',
                { className: 'vb-field', key },
                h(
                  'div',
                  { className: 'vb-row vb-between vb-wrap' },
                  h('span', { className: 'vb-strong' }, labelText),
                  h('span', { className: ok ? 'vb-muted' : 'vb-error', title: String(detail || '') }, String(detail || '—').slice(0, 400)),
                ),
                hint
                  ? h('div', { className: ok ? 'vb-muted' : 'vb-error' }, String(hint).slice(0, 600))
                  : null,
              ),
            )
          }
          const ssh = checks.ssh || {}
          addRow(
            'ssh',
            label('test.ssh'),
            Boolean(ssh.ok),
            ssh.local
              ? 'local connection (SSH not used)'
              : ssh.ok
                ? `ok${ssh.elapsedMs ? ` · ${ssh.elapsedMs} ms` : ''}`
                : ssh.error || ssh.detail || 'failed',
          )
          const python = checks.remotePython
          if (python) {
            addRow(
              'python',
              label('test.python'),
              Boolean(python.ok),
              python.ok
                ? python.selected
                  ? `${python.selected.version || python.selected.path} (${python.selected.path})`
                  : 'found'
                : python.error || python.detail || 'not found',
            )
          }
          const scratch = checks.scratchRoot
          if (scratch) {
            addRow(
              'scratch',
              label('test.scratch'),
              Boolean(scratch.ok),
              scratch.ok
                ? `ready${scratch.mode ? ` (${scratch.mode})` : ''}${scratch.resolved ? ` · ${scratch.resolved}` : ''}`
                : `${scratch.error || 'not ready'}${scratch.resolved ? ` · ${scratch.resolved}` : ''}`,
              scratch.hint,
            )
          }
          const daemon = checks.daemon
          if (daemon) {
            addRow(
              'daemon',
              label('test.daemon'),
              daemon.state === 'ready',
              `${daemon.state || 'unknown'}${daemon.build ? ` (${daemon.build})` : ''}${daemon.signed ? ' · signed' : ''}` +
                `${daemon.remotePort || daemon.port ? ` · port ${daemon.remotePort || daemon.port}` : ''}` +
                `${daemon.summary || daemon.message ? ` · ${String(daemon.summary || daemon.message).slice(0, 300)}` : ''}`,
            )
          }
          const summary = result.ready ? label('test.ready') : result.ok ? label('test.sshOnly') : label('test.failed')
          return h(
            'div',
            { className: 'vb-card flat' },
            h('div', { className: 'vb-row vb-between vb-wrap' },
              h('div', { className: result.ready ? 'vb-ok' : 'vb-error' }, summary),
              h(Button, { onClick: () => setTestResults(current => ({ ...current, [id]: null })) }, label('deploy.dismiss')),
            ),
            rows,
            result.pendingHostKey?.unknown?.length
              ? h('div', { className: 'vb-error' }, label('test.hostKey'))
              : null,
          )
        }
        return h(
          'div',
          { className: 'vb-root vb-settings' },
          h(
            'header',
            { className: 'vb-page-header' },
            h(
              'div',
              null,
              h('h1', { className: 'vb-page-title' }, label('config.title')),
              h('p', { className: 'vb-page-sub' }, label('config.intro')),
            ),
            h(Button, { onClick: reload, disabled: Boolean(busy), title: label('refresh'), 'aria-label': label('refresh') }, '↻'),
          ),
          h(ErrorBanner, { message: error || actionError, onRetry: reload }),
          h(
            Section,
            {
              title: label('section.setup'),
              className: 'vb-order-environment',
              defaultOpen: !setup.installed || Boolean(setup.error) || Boolean(setup.installing),
              actions: h(
                'div',
                { className: 'vb-actions' },
                !setup.installed
                  ? h(Button, { tone: 'primary', disabled: Boolean(busy) || setup.python?.ok === false, onClick: () => runInstall(false, false) }, setup.installing ? label('setup.installing') : label('install'))
                  : h(Button, { disabled: Boolean(busy), onClick: runDiagnosis }, label('diagnose')),
                h(
                  'details',
                  { className: 'vb-menu' },
                  h('summary', { 'aria-label': label('settings.diagnostics') }, '⋯'),
                  h(
                    'div',
                    { className: 'vb-menu-pop' },
                    h(Button, { disabled: Boolean(busy) || setup.python?.ok === false, onClick: () => runInstall(false, true) }, label('repair')),
                    h(Button, { disabled: Boolean(busy) || setup.python?.ok === false, onClick: () => runUpdate(false) }, label('update')),
                  ),
                ),
              ),
            },
            h(
              'div',
              { className: 'vb-card' },
                h(
                  'div',
                  { className: 'vb-row vb-between vb-wrap' },
                  h('span', { className: 'vb-strong' }, setup.installed ? label('setup.installed') : label('setup.notInstalled')),
                  h('span', { className: 'vb-muted vb-ellipsis' }, `${setup.venv?.package?.version || '—'} · ${setup.source?.mode || '—'} · Python ${setup.python?.version || '—'}`),
                ),
              setup.python?.ok === false
                ? h('div', { className: 'vb-error' }, label('setup.pythonRequirement'))
                : null,
              setup.backends?.needsConfirmation
                ? h('div', { className: 'vb-error' }, label('backends.confirmMissing'))
                : null,
              installPrompt
                ? h(
                    'div',
                    { className: 'vb-warn' },
                    h('div', null, installPrompt.message || label('backends.confirmMissing')),
                    h(
                      'div',
                      { className: 'vb-actions' },
                      h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: () => runInstall(true, Boolean(installPrompt.recreate)) }, label('backends.installAnyway')),
                      h(Button, { disabled: Boolean(busy), onClick: () => setInstallPrompt(null) }, label('cancel')),
                    ),
                  )
                : null,
              h(
                'details',
                { className: 'vb-advanced' },
                h('summary', null, label('setup.sourceAndLog')),
                setup.lastInstall?.installedAt
                  ? h('div', { className: 'vb-muted' }, `${label('settings.installedAt')}: ${new Date(setup.lastInstall.installedAt).toLocaleString()} · ${setup.lastInstall.sourceInfo?.commit ? setup.lastInstall.sourceInfo.commit.slice(0, 12) : ''}`)
                  : null,
                setup.backends
                  ? h(
                      'div',
                      { className: 'vb-muted' },
                      `${label('backends.openssh')}: ${setup.backends.openssh?.available ? setup.backends.openssh.version || setup.backends.openssh.path : label('backends.missing')} · ` +
                        `${label('backends.paramiko')}: ${setup.backends.paramiko?.installed ? setup.backends.paramiko.version || label('backends.installed') : label('backends.missing')}`,
                    )
                  : null,
                setup.instructions?.dir
                  ? h(
                      'div',
                      { className: 'vb-mono vb-muted vb-ellipsis', title: setup.instructions.dir },
                      `${label('setup.agentDocs')}: ${setup.instructions.dir}${setup.instructions.skills?.length ? ` · ${setup.instructions.skills.length} skills` : ''}`,
                    )
                  : null,
                h(
                  'div',
                  { className: 'vb-grid' },
                  h(
                    SelectField,
                    { label: label('setup.source'), value: draft.source.mode, onChange: updateSource('mode'), hint: label('setup.modeHint') },
                    h('option', { value: 'bundled' }, label('setup.mode.bundled')),
                    h('option', { value: 'local' }, label('setup.mode.local')),
                    h('option', { value: 'git' }, label('setup.mode.git')),
                  ),
                  h(TextField, { label: label('setup.pythonPath'), value: draft.pythonPath, onChange: updateDraft('pythonPath') }),
                  draft.source.mode === 'local'
                    ? h(TextField, { label: label('setup.localPath'), value: draft.source.localRepoPath || '', onChange: updateSource('localRepoPath'), placeholder: 'C:\\path\\to\\virtuoso-bridge-lite' })
                    : null,
                  draft.source.mode === 'git'
                    ? h(TextField, { label: label('setup.repoUrl'), value: draft.source.repoUrl || '', onChange: updateSource('repoUrl') })
                    : null,
                  draft.source.mode === 'git'
                    ? h(TextField, { label: label('setup.gitRef'), value: draft.source.gitRef || '', onChange: updateSource('gitRef') })
                    : null,
                ),
                h(
                  'div',
                  { className: 'vb-actions' },
                  h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: saveSource }, label('settings.sourceSave')),
                  h(Button, { disabled: Boolean(busy), onClick: () => invoke('setup.refresh', {}) }, label('refresh')),
                ),
                setup.installLog?.length
                  ? h('pre', { className: 'vb-pre' }, setup.installLog.slice(-25).map((line) => `${new Date(line.time).toLocaleTimeString()} [${line.level}] ${line.message}`).join('\n'))
                  : h('div', { className: 'vb-muted' }, label('setup.emptyLog')),
              ),
              diagnosis
                ? h(
                    'div',
                    { className: 'vb-card flat' },
                    h('div', { className: 'vb-strong' }, `${label('settings.diagnostics')}: ${diagnosis.ok ? label('settings.diagnosticsOk') : label('settings.diagnosticsFail')}`),
                    diagnosis.checks.map((check) =>
                      h('div', { className: 'vb-row vb-between', key: check.name },
                        h('span', null, check.name),
                        h('span', { className: check.ok ? 'vb-muted' : 'vb-error' }, check.detail),
                      ),
                    ),
                  )
                : null,
            ),
          ),
          h(
            Section,
            {
              title: label('section.connections'),
              className: 'vb-order-connections',
              defaultOpen: true,
              count: connections.length,
              actions: h(Button, { onClick: beginNew, disabled: Boolean(busy) }, label('conn.add')),
            },
            connections.length
              ? groupConnections(connections).map((group) =>
                  h(
                    ServerGroup,
                    {
                      key: group.key,
                      group,
                      busy,
                      scanning: serverScanBusy === group.key,
                      runtimes: state.runtimes || [],
                      onScan: () => scanServer(group),
                      onNew: () => beginNewOnServer(group),
                    },
                    h(
                      'div',
                      { className: 'vb-group-body' },
                      group.connections.map((connection) =>
                        h(
                          'div',
                          { className: 'vb-card', key: connection.id },
                    h(
                      'div',
                      { className: 'vb-row vb-between vb-wrap' },
                      h(
                        'div',
                        { className: 'vb-row vb-grow' },
                        h('span', { className: `vb-dot ${connection.runtime || 'stopped'}` }),
                        h('span', { className: 'vb-strong vb-ellipsis' }, connection.name),
                        connection.autoSessions ? h('span', { className: 'vb-chip' }, label('conn.autoBadge')) : null,
                        connection.subInstances?.length ? h('span', { className: 'vb-chip' }, `${connection.subInstances.length} ${label('conn.subInstances')}`) : null,
                        connection.id === state.settings.defaultConnection ? h('span', { className: 'vb-chip' }, label('conn.default')) : null,
                      ),
                      h(
                        'div',
                        { className: 'vb-actions' },
                        (() => {
                          const connectionRuntime = (state.runtimes || []).find((runtime) => runtime.connectionId === connection.id && !runtime.subInstanceId)
                          const connectionState = connectionRuntime?.state || 'stopped'
                          return ['running', 'waiting', 'starting', 'connecting'].includes(connectionState)
                            ? h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: () => invoke('runtime.stop', { connection: connection.id, runtime: connectionRuntime?.id }) }, label('stop'))
                            : h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: () => startConnection(connection) }, label('start'))
                        })(),
                        h(Button, { disabled: Boolean(busy), onClick: () => beginEdit(connection) }, label('edit')),
                        h(Button, { disabled: Boolean(busy), onClick: () => testConnection(connection) }, label('test')),
                        h(Button, { disabled: Boolean(busy) || deployBusy === connection.id, onClick: () => deployDaemon(connection, false) }, deployBusy === connection.id ? label('loading') : label('deploy.deploy')),
                        h(
                          'details',
                          { className: 'vb-menu' },
                          h('summary', { 'aria-label': label('more') }, '⋯'),
                          h(
                            'div',
                            { className: 'vb-menu-pop' },
                            connection.autoSessions
                              ? h(Button, { disabled: Boolean(busy) || instanceBusy === connection.id, onClick: () => discoverInstances(connection) }, instanceBusy === connection.id ? label('loading') : label('instances.discover'))
                              : null,
                            h(CheckField, { checked: draft.autoStart.includes(connection.id), onChange: toggleAutoStart(connection.id) }, label('conn.autoStart')),
                            h(Button, { tone: 'danger', disabled: Boolean(busy), onClick: () => removeConnection(connection) }, label('delete')),
                          ),
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'vb-mono vb-muted vb-ellipsis' },
                      `${connection.user ? `${connection.user}@` : ''}${connection.host}:${connection.autoSessions ? 'auto' : connection.port}${connection.remoteWorkDir ? ` · ${connection.remoteWorkDir}` : ''}`,
                    ),
                    testResults[connection.id]
                      ? renderTestResult(testResults[connection.id], connection.id)
                      : null,
                    conflict?.connectionId === connection.id
                      ? h(
                          'div',
                          { className: 'vb-conflict' },
                          h('div', { className: 'vb-strong' }, label('deploy.conflictTitle')),
                          h(
                            'div',
                            { className: 'vb-muted' },
                            `${label('deploy.localDaemon')} ${conflict.localVersion ? `v${conflict.localVersion}` : label('deploy.versionUnknown')} · ` +
                              `${label('deploy.remoteDaemon')} ${conflict.remoteVersion ? `v${conflict.remoteVersion}` : label('deploy.versionUnknown')}`,
                          ),
                          h('div', { className: 'vb-muted' }, label('deploy.conflictHint')),
                          h('div', { className: 'vb-mono vb-muted vb-wrap' }, conflict.message.slice(0, 500)),
                          h(
                            'div',
                            { className: 'vb-actions' },
                            h(Button, { tone: 'danger', disabled: Boolean(busy) || deployBusy === connection.id, onClick: () => deployDaemon(connection, true) }, label('deploy.overwrite')),
                            h(Button, { disabled: Boolean(busy), onClick: () => setConflict(null) }, label('cancel')),
                          ),
                        )
                      : null,
                    startErrors[connection.id]
                      ? h(
                          'div',
                          { className: 'vb-warn' },
                          h('div', { className: 'vb-strong' }, label('instances.startHint')),
                          h('div', { className: 'vb-muted' }, startErrors[connection.id]),
                        )
                      : null,
                    connection.autoSessions
                      ? h(
                          'div',
                          { className: 'vb-actions' },
                          h(
                            Button,
                            { disabled: Boolean(busy) || instanceBusy === connection.id, onClick: () => discoverInstances(connection) },
                            instanceBusy === connection.id ? label('loading') : label('instances.choose'),
                          ),
                          connection.remoteWorkDir
                            ? h('span', { className: 'vb-muted vb-ellipsis', title: connection.remoteWorkDir }, connection.remoteWorkDir)
                            : null,
                        )
                      : null,
                    instanceResults[connection.id]
                      ? h(
                          'div',
                          { className: 'vb-field' },
                          h(
                            'div',
                            { className: 'vb-row vb-between vb-wrap' },
                            h('span', { className: 'vb-label' }, label('instances.title')),
                            h(
                              'div',
                              { className: 'vb-actions' },
                              instanceResults[connection.id].allWorkDirs
                                ? h('span', { className: 'vb-muted' }, label('instances.scanAll'))
                                : h(
                                    Button,
                                    {
                                      disabled: Boolean(busy) || instanceBusy === connection.id,
                                      onClick: () => discoverInstances(connection, { allWorkDirs: true }),
                                    },
                                    label('instances.scanAll'),
                                  ),
                              h(
                                Button,
                                {
                                  disabled: Boolean(busy) || instanceBusy === connection.id,
                                  onClick: () => discoverInstances(connection, { allWorkDirs: instanceResults[connection.id].allWorkDirs === true }),
                                },
                                label('instances.refresh'),
                              ),
                            ),
                          ),
                          instanceResults[connection.id].error
                            ? h('div', { className: 'vb-error' }, `${label('instances.failed')}: ${instanceResults[connection.id].error}`)
                            : instanceResults[connection.id].allWorkDirs
                              ? null
                              : h('div', { className: 'vb-muted' }, label('instances.scopeHint')),
                          instanceResults[connection.id].error
                            ? null
                            : h(InstanceList, {
                                rows: instanceResults[connection.id].instances,
                                scopeWorkDir: instanceResults[connection.id].expectedWorkDir || connection.remoteWorkDir,
                                currentPort: connection.instancePort,
                                busy: Boolean(busy) || instanceBusy === connection.id,
                                onUse: (row) => useInstance(connection, row),
                              }),
                          instanceResults[connection.id].setupPath
                            ? h(
                                'div',
                                { className: 'vb-muted' },
                                `${label('instances.setupHint')} `,
                                h('code', { className: 'vb-code' }, instanceResults[connection.id].setupPath),
                              )
                            : null,
                          h('div', { className: 'vb-muted' }, label('instances.selectHint')),
                        )
                      : null,
                    deployResults[connection.id]
                      ? h(
                          'div',
                          { className: 'vb-warn' },
                          h('div', { className: 'vb-row vb-wrap' },
                            h('div', { className: 'vb-strong vb-grow' }, label('deploy.title')),
                            h(Button, { onClick: () => setDeployResults(current => {
                              const next = { ...current }
                              delete next[connection.id]
                              return next
                            }) }, label('deploy.dismiss')),
                          ),
                          deployResults[connection.id].shared
                            ? h('div', { className: 'vb-muted' }, deployResults[connection.id].message || label('deploy.shared'))
                            : h('div', { className: 'vb-muted' }, label('deploy.ready')),
                          deployResults[connection.id].guidance
                            ? h('div', { className: 'vb-error' }, `${label('deploy.guidance')} ${deployResults[connection.id].guidance}`)
                            : null,
                          deployResults[connection.id].scratchWarning
                            ? h('div', { className: 'vb-muted' }, deployResults[connection.id].scratchWarning)
                            : null,
                          deployResults[connection.id].scratchRoot
                            ? h(
                                'div',
                                { className: 'vb-mono vb-muted vb-ellipsis', title: deployResults[connection.id].scratchRoot },
                                `${label('test.scratch')}: ${deployResults[connection.id].scratchRoot}`,
                              )
                            : null,
                          deployResults[connection.id].setupPath
                            ? h('div', { className: 'vb-mono vb-muted vb-ellipsis', title: deployResults[connection.id].setupPath }, deployResults[connection.id].setupPath)
                            : null,
                          deployResults[connection.id].loadLine
                            ? h(
                                'div',
                                { className: 'vb-field' },
                                h('span', { className: 'vb-label' }, label('deploy.loadHint')),
                                h('div', { className: 'vb-row vb-wrap' },
                                  h('code', { className: 'vb-code' }, deployResults[connection.id].loadLine),
                                  h(Button, { onClick: () => copyDeployLine(deployResults[connection.id].loadLine) }, label('deploy.copy')),
                                ),
                              )
                            : null,
                        )
                      : null,
                    connection.daemon && connection.daemon.state !== 'ready'
                      ? h(
                          'div',
                          { className: 'vb-row vb-gap6' },
                          h('span', { className: `vb-chip daemon-${connection.daemon.state || 'unknown'}` }, `${label('daemon.title')}: ${daemonLabel(connection.daemon)}`),
                          connection.daemon.summary ? h('span', { className: 'vb-muted vb-ellipsis' }, connection.daemon.summary) : null,
                        )
                      : null,
                        ),
                      ),
                      serverScans[group.key]
                        ? h(DetectedInstances, {
                            group,
                            scan: serverScans[group.key],
                            busy,
                            scanning: serverScanBusy === group.key,
                            onScan: () => scanServer(group),
                            onAdd: (row) => beginNewFromInstance(group, row, serverScans[group.key]),
                          })
                        : null,
                    ),
                  ),
                )
              : h('div', { className: 'vb-card flat vb-muted' }, label('settings.noConnections')),
            editing
              ? h(ConnectionEditor, {
                  key: editing.id || 'new',
                  draft: editing,
                  setDraft: setEditing,
                  onSave: saveConnection,
                  onCancel: () => setEditing(null),
                  busy,
                  hasSecret: Boolean(editing.hasSecret),
                  token,
                  setToken,
                  clearToken,
                  setClearToken,
                  onDetectShell: detectShell,
                  detectMessage,
                  draftInstances,
                  draftInstanceBusy,
                  onDiscoverInstances: discoverDraftInstances,
                  onUseDraftInstance: useDraftInstance,
                  draftOwnerOf: (row) => instanceOwner(connections, row),
                })
              : null,
          ),
          h(
            Section,
            { title: label('section.defaults'), className: 'vb-order-defaults', defaultOpen: false },
            h(
              'div',
              { className: 'vb-card' },
              h(
                SelectField,
                { label: label('settings.defaultConnection'), value: draft.defaultConnection, onChange: updateDraft('defaultConnection') },
                h('option', { value: '' }, label('none')),
                connections.map((connection) => h('option', { value: connection.id, key: connection.id }, connection.name)),
              ),
              h(TextField, { label: label('settings.maxScripts'), value: draft.maxScripts, onChange: updateDraft('maxScripts'), inputMode: 'numeric' }),
              h(
                'div',
                { className: 'vb-row vb-wrap' },
                h(TextField, {
                  label: label('setup.cacheDir'),
                  value: draft.cacheDir || '',
                  onChange: updateDraft('cacheDir'),
                  hint: label('setup.cacheDirHint'),
                  placeholder: state.cacheDir || state.dataDir || '',
                }),
                workspacePicker?.pickDirectory
                  ? h(Button, { disabled: Boolean(busy), onClick: browseCacheDir }, label('setup.browse'))
                  : null,
                h(Button, { disabled: Boolean(busy), onClick: () => setDraft({ ...draft, cacheDir: '' }) }, label('setup.cacheDirDefault')),
              ),
              h(TextField, {
                label: label('settings.defaultRemoteScratchRoot'),
                value: draft.defaultRemoteScratchRoot || '',
                onChange: updateDraft('defaultRemoteScratchRoot'),
                hint: label('settings.defaultRemoteScratchRootHint'),
                placeholder: '/home/username/.virtuoso-bridge',
              }),
              h(CheckField, { checked: draft.autoInstall, onChange: (event) => setDraft({ ...draft, autoInstall: event.target.checked }) }, label('settings.autoInstall')),
              h(CheckField, { checked: draft.logToCiw, onChange: (event) => setDraft({ ...draft, logToCiw: event.target.checked }) }, label('settings.logToCiw')),
              h(CheckField, { checked: draft.ciwReport !== false, onChange: (event) => setDraft({ ...draft, ciwReport: event.target.checked }) }, label('settings.ciwReport')),
              h(CheckField, { checked: draft.installSshExtra !== false, onChange: (event) => setDraft({ ...draft, installSshExtra: event.target.checked }) }, label('backends.installExtra')),
              h('div', { className: 'vb-muted' }, label('settings.autoStartHint')),
              h(CheckField, {
                checked: draft.dshExposure === 'hybrid', disabled: Boolean(busy),
                onChange: (event) => setDraft({ ...draft, dshExposure: event.target.checked ? 'hybrid' : 'full' }),
              }, label('settings.hybrid')),
              h('div', { className: 'vb-muted' }, label('settings.hybridHint')),
              h(CheckField, {
                checked: draft.blockGoalWhileWatching, disabled: Boolean(busy),
                onChange: (event) => setDraft({ ...draft, blockGoalWhileWatching: event.target.checked }),
              }, label('settings.blockGoal')),
              h('div', { className: 'vb-muted' }, label('settings.blockGoalHint')),
              h(
                'div',
                { className: 'vb-actions' },
                h(Button, { tone: 'primary', disabled: Boolean(busy), onClick: saveSettings }, busy ? label('saving') : label('settings.settingsSave')),
              ),
            ),
          ),
          h(
            Section,
            {
              title: label('section.storage'),
              className: 'vb-order-storage',
              defaultOpen: false,
              count: caches.length,
              actions: h(Button, { disabled: Boolean(busy), onClick: () => invoke('cache.refresh', {}) }, label('refresh')),
            },
            h(
              'div',
              { className: 'vb-card' },
              state.disk
                ? h('div', { className: 'vb-muted' }, `${formatBytes(state.disk.free)} ${label('caches.free')} · ${state.cacheDir || state.dataDir}`)
                : null,
              caches.length
                ? caches.map((cache) =>
                    h(
                      'div',
                      { className: 'vb-row vb-between vb-wrap', key: cache.id },
                      h(
                        'div',
                        { className: 'vb-grow' },
                        h('div', { className: 'vb-ellipsis' }, cache.label),
                        h('div', { className: 'vb-mono vb-muted vb-ellipsis', title: cache.path }, cache.path),
                      ),
                      h(
                        'div',
                        { className: 'vb-row vb-gap6' },
                        h('span', { className: 'vb-muted' }, `${formatBytes(cache.bytes)}${cache.files ? ` · ${cache.files} ${label('caches.files')}` : ''}${cache.truncated ? ` · ${label('caches.truncated')}` : ''}`),
                        cache.clearable ? h(Button, { disabled: Boolean(busy), onClick: () => invoke('cache.clear', { cache: cache.id }) }, label('clear')) : null,
                      ),
                    ),
                  )
                : h('div', { className: 'vb-muted' }, label('caches.empty')),
            ),
          ),
          h(
            Section,
            {
              title: label('watcher.title'),
              className: 'vb-order-watcher',
              defaultOpen: false,
              count: state.tasks?.length || 0,
            },
            h(
              'div',
              { className: 'vb-card' },
              h(
                CheckField,
                {
                  checked: state.settings?.taskWatcher !== false,
                  disabled: Boolean(busy),
                  onChange: (event) => invoke('task.watcher', { enabled: event.target.checked }),
                },
                label('watcher.enable'),
              ),
              h('div', { className: 'vb-muted' }, label('watcher.hint')),
              state.settings?.taskWatcher !== false && mcp.watcher === false
                ? h('div', { className: 'vb-error' }, label('watcher.unavailable'))
                : null,
            ),
          ),
          h(
            Section,
            {
              title: label('mcp.title'),
              className: 'vb-order-mcp',
              defaultOpen: false,
              count: mcp.sessions?.length || 0,
            },
            h(
              'div',
              { className: 'vb-card' },
              h(
                'div',
                { className: 'vb-row vb-between vb-wrap' },
                h(
                  'div',
                  { className: 'vb-row vb-grow' },
                  h('span', { className: 'vb-dot ' + (mcp.enabled && !mcp.listenerError ? 'running' : 'stopped') }),
                  h('span', { className: 'vb-strong' }, mcp.enabled ? label('mcp.enabled') : label('mcp.disabled')),
                  mcp.tokenSet
                    ? h('span', { className: 'vb-chip' }, label('mcp.tokenSet'))
                    : h('span', { className: 'vb-chip' }, label('mcp.noToken')),
                  mcp.enabled ? h('span', { className: 'vb-mono vb-muted vb-ellipsis', style: { marginLeft: 'auto' },
                    title: label('mcp.endpoint') + ': ' + (mcp.endpoint || '—') }, mcp.endpoint || '—') : null,
                ),
                h(
                  Button,
                  { disabled: Boolean(busy), onClick: () => setMcp({ enabled: !mcp.enabled }) },
                  mcp.enabled ? label('mcp.disable') : label('mcp.enable'),
                ),
              ),
              mcp.listenerError ? h('div', { role: 'alert' }, mcp.listenerError) : null,
              h('label', { className: 'vb-field' }, label('mcp.port'),
                h('input', { className: 'vb-input', type: 'number', min: 1024, max: 65535, step: 1,
                  key: mcp.port, defaultValue: mcp.port ?? 32161, disabled: Boolean(busy),
                  onKeyDown: event => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    if (event.currentTarget.reportValidity()) setMcp({ port: event.currentTarget.valueAsNumber })
                  }, required: true })),
              mcp.enabled
                ? h(
                    'div',
                    { className: 'vb-field' },
                    h(
                      CheckField,
                      {
                        checked: mcp.parityTools !== false,
                        disabled: Boolean(busy),
                        onChange: (event) => setMcp({ parityTools: event.target.checked }),
                      },
                      label('mcp.parityTools'),
                    ),
                    h('div', { className: 'vb-muted' }, label('mcp.parityToolsHint')),
                    h(CheckField, {
                      checked: mcp.exposure !== 'full', disabled: Boolean(busy),
                      onChange: (event) => setMcp({ exposure: event.target.checked ? 'hybrid' : 'full' }),
                    }, label('mcp.hybrid')),
                    h('div', { className: 'vb-muted' }, label('mcp.hybridHint')),
                  )
                : null,
              h(
                'div',
                { className: 'vb-field' },
                h(
                  'div',
                  { className: 'vb-row vb-between vb-wrap' },
                  h('span', { className: 'vb-label' }, label('mcp.tokens')),
                  h(Button, { disabled: Boolean(busy), onClick: createMcpToken }, label('mcp.tokenCreate')),
                ),
                h('div', { className: 'vb-muted' }, label('mcp.tokensHint')),
                mcpTokens.length
                  ? h(
                      'div',
                      { className: 'vb-token-grid' },
                      h('span', { className: 'vb-label' }, label('mcp.tokenName')),
                      h('span', { className: 'vb-label' }, label('mcp.tokenToolset')),
                      h('span', { className: 'vb-label' }, label('mcp.tokenAccess')),
                      h('span', { className: 'vb-label' }, label('mcp.wakeMethod')),
                      h('span', { className: 'vb-label' }, label('mcp.tokenColumn')),
                      h('span', { className: 'vb-label', 'aria-hidden': true }),
                      h('span', { className: 'vb-label', 'aria-hidden': true }),
                      h('span', { className: 'vb-label', 'aria-hidden': true }),
                      mcpTokens.map((issued) => {
                        const secret = mcpSecrets[issued.id] || ''
                        const revealable = issued.revealable === true && !mcpUnstored[issued.id]
                        const created = label('mcp.created') + ' ' + new Date(issued.createdAt).toLocaleString()
                        const lastUsed = issued.lastUsedAt
                          ? ' · ' + label('mcp.tokenLastUsed') + ' ' + new Date(issued.lastUsedAt).toLocaleString()
                          : ''
                        return [
                          h(TokenNameCell, {
                            key: issued.id,
                            issued,
                            busy,
                            title: created + lastUsed,
                            onRename: (name) => configureMcpToken(issued.id, { name }),
                          }),
                          h(
                            'select',
                            {
                              className: 'vb-input',
                              key: issued.id + ':toolset',
                              value: issued.profile || 'core',
                              disabled: Boolean(busy),
                              onChange: (event) => configureMcpToken(issued.id, { profile: event.target.value }),
                            },
                            ['readonly', 'core', 'extended'].map((value) =>
                              h('option', { value, key: value }, label('mcp.profile.' + value)),
                            ),
                          ),
                          h(
                            'select',
                            {
                              className: 'vb-input',
                              key: issued.id + ':access',
                              value: issued.scope || 'readOnly',
                              disabled: Boolean(busy),
                              onChange: (event) => configureMcpToken(issued.id, { scope: event.target.value }),
                            },
                            ['readOnly', 'standard', 'admin'].map((value) =>
                              h('option', { value, key: value }, label('mcp.scope.' + value)),
                            ),
                          ),
                          h(CodexSettings, { key: issued.id + ':codex', issued, busy, configure: configureMcpToken },
                          h(
                            'div',
                            { className: 'vb-token-secret', key: issued.id + ':token' },
                            h(
                              'span',
                              { className: 'vb-mono vb-muted vb-ellipsis', title: secret || undefined },
                              secret || issued.masked || '........' + (issued.keyHint || ''),
                            ),
                            h(
                              Button,
                              {
                                disabled: Boolean(busy) || !revealable,
                                title: revealable ? undefined : label('mcp.secretMissing'),
                                onClick: () => (secret ? forgetMcpSecret(issued.id) : showMcpSecret(issued.id)),
                              },
                              label(secret ? 'mcp.hide' : 'mcp.show'),
                            ),
                            revealable
                              ? null
                              : h(
                                  Button,
                                  { disabled: Boolean(busy), onClick: () => reissueMcpSecret(issued.id) },
                                  label('mcp.newSecret'),
                                ),
                          ),
                          h(
                            Button,
                            {
                              key: issued.id + ':copy',
                              disabled: Boolean(busy) || !secret,
                              title: secret ? undefined : label('mcp.secretHidden'),
                              onClick: () => copyMcp(issued.id + ':copy', secret),
                            },
                            mcpCopied === issued.id + ':copy' ? label('mcp.copied') : label('mcp.copy'),
                          ),
                          h(
                            Button,
                            {
                              key: issued.id + ':json',
                              disabled: Boolean(busy) || !secret || !mcp.endpoint,
                              title: secret ? undefined : label('mcp.jsonHidden'),
                              onClick: () => copyMcp(issued.id + ':json', mcpConfigFor(secret)),
                            },
                            mcpCopied === issued.id + ':json' ? label('mcp.copied') : label('mcp.copyJson'),
                          ),
                          h(
                            Button,
                            {
                              key: issued.id + ':invalidate',
                              tone: 'danger',
                              disabled: Boolean(busy),
                              onClick: () => revokeMcpToken(issued.id),
                            },
                            label('mcp.invalidate'),
                          ),
                          ),
                          issued.sessions?.length
                            ? h(TokenActivities, {
                                key: issued.id + ':activities',
                                sessions: issued.sessions,
                                busy,
                                onClose: closeMcpSession,
                              })
                            : null,
                        ]
                      }),
                    )
                  : h('div', { className: 'vb-muted' }, label('mcp.noTokens')),
              ),
              !mcp.enabled ? h('div', { className: 'vb-muted' }, label('mcp.disabledHint')) : null,
            ),
          ),
          h(
            Section,
            {
              title: label('section.globalHistory'),
              className: 'vb-order-activity',
              defaultOpen: false,
              count: (state.actions?.length || 0) + (state.logs?.length || 0),
              actions: h(
                'div',
                { className: 'vb-actions' },
                h(Button, { disabled: Boolean(busy) || !state.actions?.length, onClick: () => invoke('actions.clear', {}) }, label('actions.clear')),
                h(Button, { disabled: Boolean(busy) || !state.logs?.length, onClick: () => invoke('logs.clear', {}) }, label('logs.clear')),
              ),
            },
            h(
              'div',
              { className: 'vb-card' },
              state.actions?.length
                ? h(
                    'div',
                    { className: 'vb-field' },
                    h('div', { className: 'vb-label' }, label('history.operations')),
                    state.actions
                      .slice()
                      .sort((left, right) => (right.finishedAt ?? right.startedAt) - (left.finishedAt ?? left.startedAt))
                      .slice(0, 20)
                      .map((action) =>
                        h(
                          'div',
                          { className: 'vb-row vb-between vb-wrap', key: action.id },
                          h(
                            'div',
                            { className: 'vb-row vb-grow' },
                            h('span', { className: action.state === 'running' ? 'vb-op-pulse' : 'vb-dot' }),
                            h('span', { className: 'vb-mono vb-muted' }, `${label(historyTypeKey(action.kind))}:`),
                            h('span', { className: 'vb-ellipsis' }, action.label || action.kind),
                          ),
                          h(Pill, { state: action.state }),
                        ),
                      ),
                  )
                : null,
              state.logs?.length
                ? h(
                    'div',
                    { className: 'vb-field' },
                    h('div', { className: 'vb-label' }, label('section.logs')),
                    state.logs
                      .slice(-20)
                      .reverse()
                      .map((entry, index) =>
                        h(
                          'div',
                          { className: `vb-logline ${entry.level || 'info'}`, key: `${entry.time}-${index}` },
                          h('span', { className: 'vb-logtime' }, new Date(entry.time).toLocaleTimeString()),
                          h('span', { className: 'vb-logmsg' }, entry.message),
                        ),
                      ),
                  )
                : null,
              !state.actions?.length && !state.logs?.length ? h('div', { className: 'vb-muted' }, label('logs.empty')) : null,
            ),
          ),
          h(
            'footer',
            { className: 'vb-project-credit' },
            label('config.basedOn'),
            h(
              'a',
              { href: PROJECT_URL, target: '_blank', rel: 'noreferrer', title: PROJECT_URL },
              'Arcadia-1/virtuoso-bridge-lite',
            ),
          ),
        )
      }

      function BridgeMark(props) {
        return h(BridgeGlyph, { size: Number(props?.size) || 16, className: 'vb-panel-icon' })
      }

      function PanelIcon(props) {
        return h(BridgeMark, { size: props?.size })
      }

      function ConfigPanel() {
        return h('div', { className: 'vb-main-panel' }, h(ConfigPage))
      }

      function EnvironmentConnections({ sessionId, dismissOverlay }) {
        const { state } = useBridgeState()
        if (!sessionId) return null
        // The dashboard is host-wide. A session may use a runtime directly or
        // through a watch, which can outlive the in-memory runtime agent list.
        const watches = sessionWatches(state, sessionId).filter(task => task.usesBridge)
        const connections = new Map()
        for (const runtime of state?.runtimes || []) {
          // A live SSH tunnel alone is not an established Virtuoso connection.
          if (runtime.state !== 'running' || (runtime.connectionStatus && runtime.connectionStatus !== 'ok') ||
              runtime.health?.daemonResponsive === false) continue
          if (!runtime.connectionId) continue
          const attached = runtime.agents?.some(agent => agent.sessionId === sessionId)
          if (!attached && !watches.some(task => task.connectionId === runtime.connectionId &&
              (task.subInstanceId || '') === (runtime.subInstanceId || ''))) continue
          const connection = state.connections?.find(item => item.id === runtime.connectionId)
          if ((runtime.kind || connection?.kind) !== 'remote') continue
          if (!connections.has(runtime.connectionId)) {
            connections.set(runtime.connectionId, { runtime, connection, instances: new Set() })
          }
          if (runtime.subInstanceName) connections.get(runtime.connectionId).instances.add(runtime.subInstanceName)
        }
        const rows = []
        for (const { runtime, connection, instances } of connections.values()) {
          const name = [runtime.name || connection?.name || runtime.connectionId, [...instances].join(', ')].filter(Boolean).join(' / ')
          const host = runtime.host || connection?.host
          const title = [name, host, stateLabel(runtime.state), label('runtime.show')].filter(Boolean).join(' · ')
          rows.push(h('div', { key: runtime.connectionId, 'data-session-panel-row': '' },
            h('button', {
              type: 'button', 'data-row-part': 'body', title, 'aria-label': title,
              onClick: () => { ctx.sidebarRight.openTab(KIND); dismissOverlay() },
            },
              h('span', { 'data-row-part': 'icon', 'aria-hidden': true }, h(BridgeMark, { size: 16 })),
              h('span', { 'data-row-part': 'content' }, name,
                host && host !== name ? h('span', { className: 'vb-environment-host' }, host) : null),
            ),
            h('span', { 'data-row-part': 'trailing' }, h(Pill, { state: runtime.state })),
          ))
        }
        return rows.length ? rows : null
      }

      function sessionWatches(state, sessionId) {
        return (state?.tasks || []).filter(task => task.state === 'watching' &&
          task.origin?.kind === 'dsh' && task.origin.sessionId === sessionId)
      }

      // Watch ids are unique within a connection, not across the dashboard.
      const activityItemId = task => JSON.stringify([task.connectionId, task.id])

      function observeWatches(sessionId) {
        let previous, items = []
        return {
          subscribe: subscribeBridgeState,
          getSnapshot() {
            const state = stateChannel.state
            if (state === previous) return items
            previous = state
            const watches = sessionWatches(state, sessionId)
            const subject = task => task.label || task.condition || shortId(task.id)
            const counts = new Map()
            for (const task of watches) counts.set(subject(task), (counts.get(subject(task)) || 0) + 1)
            items = watches.map(task => {
              const sample = task.lastSample || {}
              const tone = taskStatus(task, sample, (sample.runs || []).map(runStatus))
              const pending = task.kind === 'wait_for_resource' || tone === 'pending'
              const name = subject(task)
              const connection = state.connections?.find(item => item.id === task.connectionId)
              return {
                id: activityItemId(task), text: counts.get(name) > 1 ? `${name} · ${connection?.name || task.connectionId}` : name,
                status: tone === 'failed' ? 'failed' : pending ? 'waiting' : 'running',
                time: tone === 'failed' ? sample.at : task.createdAt,
                action: { kind: 'goto', onClick: () => openTaskWatcher(task) },
              }
            })
            return items
          },
        }
      }

      function WatchDetails({ sessionId, itemId }) {
        const { state } = useBridgeState()
        const task = sessionWatches(state, sessionId).find(item => activityItemId(item) === itemId)
        if (!task) return null
        const connectionName = state.connections?.find(item => item.id === task.connectionId)?.name || task.connectionId
        return h(TaskRow, { key: itemId, task, preview: true, connectionName })
      }

      ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'virtuoso-bridge: locale')
      // The native session panel owns hover placement, timers and goto dismissal.
      ctx.inject?.(['sessionPanelActivities'], panel => {
        panel.effect(() => panel.sessionPanelActivities.register({
          id: PANEL_ID, title: () => label('section.watched'), order: 310, observe: observeWatches,
        }), 'virtuoso-bridge: watched tasks')
      })
      ctx.effect(() => ctx.slots.inject('conversation.session.panel.environment.row', () =>
        ctx.slots.register({ name: 'conversation.session.panel.environment.row', id: PANEL_ID, order: 50, locale: NS }, EnvironmentConnections),
      ), 'virtuoso-bridge: environment connections')
      for (const [name, component] of [
        ['conversation.session.panel.activity.icon', PanelIcon],
        ['conversation.session.panel.activity.item.status', watchIcon],
        ['conversation.session.panel.activity.item.details', WatchDetails],
      ]) {
        ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, key: PANEL_ID, locale: NS }, component)),
          'virtuoso-bridge: ' + name)
      }

      function RuntimeOpener(props) {
        const { state } = useBridgeState()
        const sessionId = props?.sessionId
        const activeStates = ['running', 'waiting', 'starting', 'connecting', 'needs-trust']
        const runtime = state?.runtimes?.find(
          (entry) =>
            activeStates.includes(entry.state) &&
            (entry.agents ?? []).some((agent) => String(agent.sessionId) === String(sessionId)),
        )
        if (!runtime) return null
        const runningForSession = (state?.actions ?? []).some(
          (action) => action.state === 'running' && String(action.agentId || '') === String(sessionId),
        )
        const blocked =
          runtime.dialog?.status === 'blocked' ||
          runtime.state === 'waiting' ||
          runtime.state === 'needs-trust' ||
          runtime.state === 'starting' ||
          runtime.state === 'connecting' ||
          runtime.health?.daemonResponsive === false
        const failed = runtime.state === 'error' || runtime.dialog?.status === 'indeterminate'
        const connected = runtime.state === 'running' && runtime.health?.daemonResponsive !== false && !blocked
        const tone = failed ? 'error' : blocked ? 'warn' : connected ? 'ok' : 'warn'
        const toggle = () => {
          const sidebar = ctx.sidebarRight
          if (!sidebar?.openTab) return
          let current
          try {
            current = sidebar.active?.()
          } catch {
            current = undefined
          }
          const currentKind = current?.kind ?? current?.record?.kind ?? current?.definition?.kind ?? current?.tab?.kind ?? current?.tab?.record?.kind
          const currentId = current?.id ?? current?.tabId ?? current?.tab?.id
          try {
            if (sidebar.isExpanded?.() && currentKind === KIND && currentId) sidebar.close(currentId)
            else sidebar.openTab(KIND)
          } catch (failure) {
            console.error('virtuoso-bridge: could not toggle the runtime panel', failure)
          }
        }
        return h(
          'button',
          {
            type: 'button',
            className: 'vb-open',
            title: label('runtime.open'),
            'aria-label': label('runtime.open'),
            onClick: toggle,
          },
          h(BridgeMark, { size: 18 }),
          h('span', { className: `vb-open-dot ${tone}${runningForSession && connected ? ' breathing' : ''}`, 'aria-hidden': true }),
        )
      }

      function runtimeTabTitle() {
        return 'Virtuoso Bridge'
      }

      function RuntimeTabTitle() {
        return h(
          'span',
          { className: 'vb-tab-title', title: 'Virtuoso Bridge', 'aria-label': 'Virtuoso Bridge' },
          h(BridgeMark, { size: 14 }),
          h('span', { className: 'vb-tab-label' }, 'Virtuoso Bridge'),
        )
      }

      ctx.effect(() => {
        const style = document.createElement('style')
        style.textContent = SCRIPT_CSS
        document.head.appendChild(style)
        return () => style.remove()
      }, 'virtuoso-bridge: script tool styles')
      ctx.effect(
        () =>
          ctx.slots.inject('tool.call.toolview', () =>
            ctx.slots.register({ name: 'tool.call.toolview', key: SCRIPT_TOOL, locale: NS }, ScriptToolView),
          ),
        'virtuoso-bridge: script tool view',
      )
      ctx.effect(
        () =>
          ctx.slots.inject('tool.call.toolview', () =>
            ctx.slots.register({ name: 'tool.call.toolview', key: API_TOOL, locale: NS }, ApiToolView),
          ),
        'virtuoso-bridge: bridge call tool view',
      )
      ctx.effect(
        () => ctx.slots.inject('sidebar.session.row.trailing', () =>
          ctx.slots.register({ name: 'sidebar.session.row.trailing', id: PANEL_ID, order: 0, locale: NS }, SessionWatchBadge),
        ),
        'virtuoso-bridge: session watch badge',
      )
      ctx.effect(
        () => ctx.slots.inject('sidebar.workspaces.session.row.action', () =>
          ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: PANEL_ID, order: 50, locale: NS }, SessionWatchAction),
        ),
        'virtuoso-bridge: session watch action',
      )
      ctx.effect(
        () =>
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 20,
                label: () => label('config.sidebarTitle'),
                locale: NS,
              },
              PanelIcon,
            ),
          ),
        'virtuoso-bridge: sidebar panel icon',
      )
      ctx.effect(
        () =>
          ctx.slots.inject('main', () =>
            ctx.slots.register({ name: 'main', key: PANEL_ID }, ConfigPanel),
          ),
        'virtuoso-bridge: configuration panel',
      )
      ctx.effect(
        () =>
          ctx.sidebarRightTabs.register({
            id: TYPE_ID,
            kind: KIND,
            priority: 'extension',
            keepMounted: true,
            title: runtimeTabTitle,
            guide: [
              {
                id: 'runtime',
                order: 40,
                title: runtimeTabTitle,
                description: () => label('runtime.description'),
                icon: BridgeMark,
              },
            ],
          }),
        'virtuoso-bridge: runtime tab type',
      )
      ctx.effect(
        () =>
          ctx.slots.inject('sidebar.right.pane.tab', () =>
            ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TYPE_ID, locale: NS }, RuntimePanelBody),
          ),
        'virtuoso-bridge: runtime panel body',
      )
      ctx.effect(
        () =>
          ctx.slots.inject('sidebar.right.pane.tab.title', () =>
            ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: TYPE_ID }, RuntimeTabTitle),
          ),
        'virtuoso-bridge: runtime tab title',
      )
      ctx.effect(
        () =>
          ctx.slots.inject('conversation.input.left', () =>
            ctx.slots.register({ name: 'conversation.input.left', id: PANEL_ID, order: 20, locale: NS }, RuntimeOpener),
          ),
        'virtuoso-bridge: runtime toggle',
      )
    }

    return {
      inject: ['slots', 'locale', 'layout', 'sidebarRight', 'sidebarRightTabs'],
      apply,
    }
  },
})
