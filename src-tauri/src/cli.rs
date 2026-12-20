use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    env,
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::watch,
    time::timeout,
};

const MAX_STDOUT_BYTES: usize = 20 * 1024 * 1024;
const MAX_STDERR_BYTES: usize = 64 * 1024;

#[cfg(unix)]
const ENV_START: &[u8] = b"\0__STORYAGENT_ENV_START__\0";
#[cfg(unix)]
const ENV_END: &[u8] = b"\0__STORYAGENT_ENV_END__\0";
#[cfg(unix)]
const ENV_NL_START: &[u8] = b"\0__STORYAGENT_ENV_NL_START__\0";
#[cfg(unix)]
const ENV_NL_END: &[u8] = b"\0__STORYAGENT_ENV_NL_END__\0";
#[cfg(unix)]
const SHELL_ENV_SCRIPT: &str = r#"exec /bin/sh -c 'printf "\000__STORYAGENT_ENV_START__\000"; if env -0 2>/dev/null; then printf "\000__STORYAGENT_ENV_END__\000"; else printf "\000__STORYAGENT_ENV_NL_START__\000"; env; printf "\000__STORYAGENT_ENV_NL_END__\000"; fi'"#;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliRequest {
    id: String,
    command: String,
    args: Vec<String>,
    stdin: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliResponse {
    status: i32,
    stdout: String,
    stderr: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliCheckResult {
    path: String,
    version: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Chunk {
    id: String,
    bytes: Vec<u8>,
}

#[derive(Clone)]
struct CliEnvironment {
    paths: OsString,
    env: BTreeMap<OsString, OsString>,
}

#[derive(Deserialize)]
struct CodexCatalog {
    #[serde(default)]
    models: Vec<CodexCatalogModel>,
}

#[derive(Deserialize)]
struct CodexCatalogModel {
    slug: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeSettings {
    model: Option<String>,
    env: Option<BTreeMap<String, String>>,
    model_picker: Option<ClaudeModelPicker>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct ClaudeModelPicker {
    options: Vec<ClaudeModelOption>,
    replace_built_in_options: bool,
}

#[derive(Deserialize)]
struct ClaudeModelOption {
    model: String,
}

#[cfg(unix)]
fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

#[cfg(unix)]
fn rfind_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .rposition(|window| window == needle)
}

#[cfg(unix)]
fn parse_login_shell_env(stdout: &[u8]) -> Option<BTreeMap<OsString, OsString>> {
    use std::os::unix::ffi::OsStrExt;

    if let Some(start) = rfind_subslice(stdout, ENV_START) {
        let body = &stdout[start + ENV_START.len()..];
        if let Some(end) = find_subslice(body, ENV_END) {
            let mut vars = BTreeMap::new();
            for entry in body[..end].split(|&byte| byte == 0) {
                if let Some(eq) = entry.iter().position(|&byte| byte == b'=') {
                    let key = &entry[..eq];
                    let value = &entry[eq + 1..];
                    if !key.is_empty() {
                        vars.insert(
                            OsStr::from_bytes(key).to_owned(),
                            OsStr::from_bytes(value).to_owned(),
                        );
                    }
                }
            }
            return (!vars.is_empty()).then_some(vars);
        }
    }

    if let Some(start) = rfind_subslice(stdout, ENV_NL_START) {
        let body = &stdout[start + ENV_NL_START.len()..];
        if let Some(end) = find_subslice(body, ENV_NL_END) {
            let mut vars = BTreeMap::new();
            for line in body[..end].split(|&byte| byte == b'\n') {
                if let Some(eq) = line.iter().position(|&byte| byte == b'=') {
                    let key = &line[..eq];
                    let value = &line[eq + 1..];
                    if !key.is_empty()
                        && key
                            .iter()
                            .all(|&byte| byte.is_ascii_alphanumeric() || byte == b'_')
                    {
                        vars.insert(
                            OsStr::from_bytes(key).to_owned(),
                            OsStr::from_bytes(value).to_owned(),
                        );
                    }
                }
            }
            return (!vars.is_empty()).then_some(vars);
        }
    }

    None
}

#[cfg(unix)]
fn should_inherit_shell_env(key: &OsStr) -> bool {
    let Some(name) = key.to_str() else {
        return false;
    };
    if name.is_empty() || name.starts_with("BASH_FUNC_") {
        return false;
    }
    !matches!(
        name,
        "PATH"
            | "_"
            | "SHLVL"
            | "PWD"
            | "OLDPWD"
            | "HOME"
            | "USERPROFILE"
            | "XDG_CONFIG_HOME"
            | "XDG_DATA_HOME"
            | "XDG_STATE_HOME"
            | "XDG_CACHE_HOME"
            | "APPDATA"
            | "LOCALAPPDATA"
            | "CODEX_HOME"
            | "CLAUDE_CONFIG_DIR"
            | "CLAUDECODE"
            | "CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD"
            | "CLAUDE_CODE_PLUGIN_CACHE_DIR"
            | "CODEX_THREAD_ID"
            | "BASH_ENV"
            | "ENV"
            | "ZDOTDIR"
            | "TERM"
            | "COLORTERM"
            | "CLICOLOR"
            | "NO_COLOR"
            | "LINES"
            | "COLUMNS"
            | "PS1"
            | "PS2"
            | "PS3"
            | "PS4"
            | "PROMPT"
            | "RPROMPT"
    )
}

// Apps launched from the desktop may not inherit PATH or proxy/auth variables set by the user's shell.
#[cfg(unix)]
async fn login_shell_env(shell: &Path) -> Option<BTreeMap<OsString, OsString>> {
    let mut command = Command::new(shell);
    command
        .arg("-ilc")
        .arg(SHELL_ENV_SCRIPT)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = timeout(Duration::from_secs(5), command.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    parse_login_shell_env(&output.stdout)
}

fn cli_paths(inherited: &OsStr, shell_path: Option<&OsStr>) -> OsString {
    let mut dirs: Vec<PathBuf> = shell_path
        .map(env::split_paths)
        .into_iter()
        .flatten()
        .collect();
    dirs.extend(env::split_paths(inherited));

    #[cfg(unix)]
    {
        dirs.extend([
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
            PathBuf::from("/usr/bin"),
            PathBuf::from("/bin"),
        ]);
        if let Some(home) = env::var_os("HOME").map(PathBuf::from) {
            dirs.push(home.join(".local/bin"));
            dirs.push(home.join(".npm-global/bin"));
            dirs.push(home.join(".volta/bin"));
            dirs.push(home.join(".bun/bin"));
            dirs.push(home.join(".cargo/bin"));
        }
    }
    #[cfg(windows)]
    if let Some(appdata) = env::var_os("APPDATA") {
        dirs.push(PathBuf::from(appdata).join("npm"));
    }

    let mut seen = HashSet::new();
    let unique: Vec<PathBuf> = dirs
        .into_iter()
        .filter(|dir| dir.is_absolute() && seen.insert(dir.clone()))
        .collect();
    env::join_paths(unique).unwrap_or_else(|_| inherited.to_owned())
}

async fn cli_environment() -> CliEnvironment {
    let inherited = env::var_os("PATH").unwrap_or_default();

    #[cfg(unix)]
    let (shell_env, shell_path) = {
        let shell = PathBuf::from(env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into()));
        if let Some(mut vars) = login_shell_env(&shell).await {
            let shell_path = vars.remove(OsStr::new("PATH"));
            vars.retain(|key, _| should_inherit_shell_env(key) && env::var_os(key).is_none());
            (vars, shell_path)
        } else {
            (BTreeMap::new(), None)
        }
    };
    #[cfg(not(unix))]
    let (shell_env, shell_path): (BTreeMap<OsString, OsString>, Option<OsString>) =
        (BTreeMap::new(), None);

    let paths = cli_paths(&inherited, shell_path.as_deref());
    CliEnvironment {
        paths,
        env: shell_env,
    }
}

fn is_executable(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return path
            .metadata()
            .map(|meta| meta.permissions().mode() & 0o111 != 0)
            .unwrap_or(false);
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn resolve_command_in(command: &str, paths: &OsStr) -> Result<PathBuf, String> {
    let trimmed = command.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("请填写有效的 CLI 命令".into());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        let path = PathBuf::from(trimmed);
        if is_executable(&path) {
            return Ok(path);
        }
        return Err(format!("未找到可执行命令：{trimmed}"));
    }

    #[cfg(windows)]
    let candidates: Vec<String> = {
        let mut list = vec![trimmed.to_string()];
        if !trimmed.contains('.') {
            for ext in [".cmd", ".exe", ".bat"] {
                list.push(format!("{trimmed}{ext}"));
            }
        }
        list
    };
    #[cfg(not(windows))]
    let candidates: Vec<String> = vec![trimmed.to_string()];

    for dir in env::split_paths(paths) {
        for name in &candidates {
            let candidate = dir.join(name);
            if is_executable(&candidate) {
                return Ok(candidate);
            }
        }
    }
    Err(format!("未找到命令：{trimmed}"))
}

impl CliEnvironment {
    fn command(&self, program: &str) -> Result<(PathBuf, Command), String> {
        let resolved = resolve_command_in(program, &self.paths)?;
        let mut command = Command::new(&resolved);
        command
            .envs(&self.env)
            .env("PATH", &self.paths)
            .env("NO_COLOR", "1")
            .kill_on_drop(true);
        #[cfg(target_os = "windows")]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        Ok((resolved, command))
    }
}

fn parse_cli_version(output: &str) -> Option<String> {
    let line = output
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())?;
    for token in line.split(|ch: char| ch.is_whitespace() || ch == ',' || ch == ')' || ch == '(') {
        let candidate = token.trim_start_matches(['v', 'V']);
        if let Some(first) = candidate.chars().next()
            && first.is_ascii_digit()
            && candidate.contains('.')
            && candidate
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '+'))
        {
            return Some(candidate.to_owned());
        }
    }
    Some(line.chars().take(32).collect())
}

#[tauri::command]
pub async fn check_cli_command(command: String) -> Result<CliCheckResult, String> {
    let environment = cli_environment().await;
    let (resolved, mut probe) = environment.command(&command)?;
    probe.arg("--version").stdin(Stdio::null());
    let version = timeout(Duration::from_secs(5), probe.output())
        .await
        .ok()
        .and_then(Result::ok)
        .filter(|output| output.status.success())
        .and_then(|output| {
            let stdout = String::from_utf8_lossy(&output.stdout);
            parse_cli_version(&stdout).or_else(|| {
                let stderr = String::from_utf8_lossy(&output.stderr);
                parse_cli_version(&stderr)
            })
        });
    Ok(CliCheckResult {
        path: resolved.to_string_lossy().into_owned(),
        version,
    })
}

fn add_model(models: &mut Vec<String>, seen: &mut HashSet<String>, id: &str) {
    let trimmed = id.trim();
    if !trimmed.is_empty() && seen.insert(trimmed.to_owned()) {
        models.push(trimmed.to_owned());
    }
}

fn is_claude_model_variable(key: &str) -> bool {
    key == "ANTHROPIC_MODEL"
        || key == "ANTHROPIC_SMALL_FAST_MODEL"
        || (key.starts_with("ANTHROPIC_DEFAULT_") && key.ends_with("_MODEL"))
}

fn claude_settings(dir: &Path) -> ClaudeSettings {
    std::fs::read_to_string(dir.join("settings.json"))
        .ok()
        .and_then(|contents| serde_json::from_str(&contents).ok())
        .unwrap_or_default()
}

fn claude_models_from(
    settings: ClaudeSettings,
    extra_env: impl Iterator<Item = (String, String)>,
) -> Vec<String> {
    let mut vars = settings.env.unwrap_or_default();
    if let Some(model) = settings.model.as_deref()
        && !model.trim().is_empty()
    {
        vars.entry("ANTHROPIC_MODEL".into())
            .or_insert_with(|| model.trim().to_owned());
    }
    vars.extend(extra_env);

    let mut models = Vec::new();
    let mut seen = HashSet::new();
    let picker = settings.model_picker.unwrap_or_default();
    for option in picker.options {
        add_model(&mut models, &mut seen, &option.model);
    }
    if !picker.replace_built_in_options {
        for (key, value) in &vars {
            if is_claude_model_variable(key) {
                add_model(&mut models, &mut seen, value);
            }
        }
    }
    models
}

fn parse_toml_string(text: &str, key: &str) -> Option<String> {
    for raw in text.lines() {
        let line = raw.trim();
        if line.starts_with('[') {
            break; // Only top-level keys.
        }
        if line.starts_with('#') {
            continue;
        }
        let Some((name, rest)) = line.split_once('=') else {
            continue;
        };
        if name.trim() != key {
            continue;
        }
        let value = rest.trim();
        if let Some(stripped) = value
            .strip_prefix('"')
            .and_then(|s| s.split_once('"').map(|(inner, _)| inner))
        {
            return (!stripped.trim().is_empty()).then(|| stripped.trim().to_owned());
        }
        if let Some(stripped) = value
            .strip_prefix('\'')
            .and_then(|s| s.split_once('\'').map(|(inner, _)| inner))
        {
            return (!stripped.trim().is_empty()).then(|| stripped.trim().to_owned());
        }
    }
    None
}

async fn codex_models(environment: &CliEnvironment, command: &str) -> Vec<String> {
    let mut models = Vec::new();
    let mut seen = HashSet::new();
    let codex_home = env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".codex")));

    if let Some(home) = codex_home {
        if let Ok(text) = std::fs::read_to_string(home.join("config.toml")) {
            if let Some(catalog_path) = parse_toml_string(&text, "model_catalog_json") {
                let path = Path::new(&catalog_path);
                let resolved = if path.is_absolute() {
                    path.to_path_buf()
                } else {
                    home.join(path)
                };
                if let Ok(catalog_text) = std::fs::read_to_string(resolved)
                    && let Ok(catalog) = serde_json::from_str::<CodexCatalog>(&catalog_text)
                {
                    for model in catalog.models {
                        add_model(&mut models, &mut seen, &model.slug);
                    }
                }
            }
            if let Some(default_model) = parse_toml_string(&text, "model") {
                add_model(&mut models, &mut seen, &default_model);
            }
        }
    }

    if let Ok((_, mut probe)) = environment.command(command) {
        probe.args(["debug", "models"]).stdin(Stdio::null());
        if let Ok(Ok(output)) = timeout(Duration::from_secs(10), probe.output()).await
            && output.status.success()
            && let Ok(catalog) = serde_json::from_slice::<CodexCatalog>(&output.stdout)
        {
            let mut live_models = Vec::new();
            let mut live_seen = HashSet::new();
            for model in catalog.models {
                add_model(&mut live_models, &mut live_seen, &model.slug);
            }
            for model in models {
                add_model(&mut live_models, &mut live_seen, &model);
            }
            models = live_models;
        }
    }

    models
}

fn parse_agy_models(output: &str) -> Vec<String> {
    let mut models = Vec::new();
    let mut seen = HashSet::new();
    for line in output.lines() {
        let Some((id, _)) = line.trim().split_once('\t') else {
            continue;
        };
        let id = id.trim();
        if id.is_empty() {
            continue;
        }
        if id.starts_with("gemini-")
            && !id.contains('/')
            && let Some((base, effort)) = id.rsplit_once('-')
            && matches!(effort, "none" | "low" | "medium" | "high" | "xhigh" | "max")
        {
            add_model(&mut models, &mut seen, base);
        } else {
            add_model(&mut models, &mut seen, id);
        }
    }
    models
}

async fn agy_models(environment: &CliEnvironment, command: &str) -> Vec<String> {
    let Ok((_, mut probe)) = environment.command(command) else {
        return Vec::new();
    };
    probe.arg("models").stdin(Stdio::null());
    match timeout(Duration::from_secs(15), probe.output()).await {
        Ok(Ok(output)) if output.status.success() => {
            parse_agy_models(&String::from_utf8_lossy(&output.stdout))
        }
        _ => Vec::new(),
    }
}

#[tauri::command]
pub async fn get_cli_models(preset: String, command: String) -> Result<Vec<String>, String> {
    let environment = cli_environment().await;
    match preset.as_str() {
        "claude" => {
            let host = env::var_os("CLAUDE_CONFIG_DIR")
                .map(PathBuf::from)
                .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".claude")));
            let settings = host.as_deref().map(claude_settings).unwrap_or_default();
            let extra_env = environment
                .env
                .into_iter()
                .chain(env::vars_os())
                .filter_map(|(k, v)| {
                    let key = k.to_str()?;
                    if !is_claude_model_variable(key) {
                        return None;
                    }
                    Some((key.to_owned(), v.to_str()?.to_owned()))
                })
                .collect::<Vec<_>>();
            Ok(claude_models_from(settings, extra_env.into_iter()))
        }
        "codex" => {
            let program = if command.trim().is_empty() {
                "codex"
            } else {
                command.trim()
            };
            Ok(codex_models(&environment, program).await)
        }
        "gemini" => {
            let mut models = Vec::new();
            let mut seen = HashSet::new();
            if let Some(home) = env::var_os("HOME").map(PathBuf::from)
                && let Ok(text) = std::fs::read_to_string(home.join(".gemini/settings.json"))
                && let Ok(value) = serde_json::from_str::<serde_json::Value>(&text)
            {
                if let Some(model) = value
                    .get("model")
                    .and_then(|v| v.as_str().or_else(|| v.get("name").and_then(|n| n.as_str())))
                {
                    add_model(&mut models, &mut seen, model);
                }
            }
            Ok(models)
        }
        "agy" => {
            let program = if command.trim().is_empty() {
                "agy"
            } else {
                command.trim()
            };
            Ok(agy_models(&environment, program).await)
        }
        _ => Ok(Vec::new()),
    }
}

#[tauri::command]
pub async fn cli_request(
    app: AppHandle,
    state: State<'_, crate::network::Requests>,
    request: CliRequest,
) -> Result<CliResponse, String> {
    let environment = cli_environment().await;
    let (_, mut cmd) = environment.command(&request.command)?;
    if request.args.iter().any(|arg| arg.contains('\0')) {
        return Err("命令参数包含无效字符".into());
    }

    let (sender, mut cancel) = watch::channel(false);
    {
        let mut requests = state.0.lock().map_err(|_| "请求状态不可用")?;
        requests.begin(&request.id, sender)?;
    }

    let result = async {
        cmd.args(&request.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("无法启动命令 {}：{e}", request.command.trim()))?;

        let stdin_handle = child.stdin.take().map(|mut stdin| {
            let input = request.stdin;
            tokio::spawn(async move {
                if let Some(input) = input {
                    let _ = stdin.write_all(input.as_bytes()).await;
                    let _ = stdin.flush().await;
                }
                drop(stdin);
            })
        });

        let mut stdout = child.stdout.take().ok_or("无法读取命令输出")?;
        let stderr_handle = child.stderr.take().map(|mut err| {
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                while let Ok(n) = err.read(&mut chunk).await {
                    if n == 0 {
                        break;
                    }
                    let remaining = MAX_STDERR_BYTES.saturating_sub(buf.len());
                    if remaining > 0 {
                        buf.extend_from_slice(&chunk[..n.min(remaining)]);
                    }
                }
                buf
            })
        });

        let mut out_bytes = Vec::new();
        let mut buf = [0u8; 8192];
        loop {
            let read_result = tokio::select! {
                res = stdout.read(&mut buf) => res.map_err(|e| format!("读取命令输出失败：{e}"))?,
                _ = cancel.changed() => {
                    let _ = child.kill().await;
                    if let Some(handle) = stdin_handle {
                        handle.abort();
                    }
                    if let Some(handle) = stderr_handle {
                        handle.abort();
                    }
                    return Err("请求已停止".into());
                }
            };
            if read_result == 0 {
                break;
            }
            if out_bytes.len() + read_result > MAX_STDOUT_BYTES {
                let _ = child.kill().await;
                if let Some(handle) = stdin_handle {
                    handle.abort();
                }
                if let Some(handle) = stderr_handle {
                    handle.abort();
                }
                return Err("输出超过 20 MB".into());
            }
            let slice = &buf[..read_result];
            out_bytes.extend_from_slice(slice);
            let _ = app.emit(
                "cli-chunk",
                Chunk {
                    id: request.id.clone(),
                    bytes: slice.to_vec(),
                },
            );
        }

        let status = tokio::select! {
            res = child.wait() => res.map_err(|e| format!("等待命令结束失败：{e}"))?,
            _ = cancel.changed() => {
                let _ = child.kill().await;
                if let Some(handle) = stdin_handle {
                    handle.abort();
                }
                if let Some(handle) = stderr_handle {
                    handle.abort();
                }
                return Err("请求已停止".into());
            }
        };

        if let Some(handle) = stdin_handle {
            let _ = handle.await;
        }
        let stderr_bytes = if let Some(handle) = stderr_handle {
            handle.await.unwrap_or_default()
        } else {
            Vec::new()
        };

        Ok(CliResponse {
            status: status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out_bytes).into_owned(),
            stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
        })
    }
    .await;

    state
        .0
        .lock()
        .map_err(|_| "请求状态不可用")?
        .finish(&request.id);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_agy_models_and_collapses_effort_suffixes() {
        let output = "gemini-2.5-pro-high\tGemini 2.5 Pro (High)\ngemini-2.5-pro-low\tGemini 2.5 Pro (Low)\nclaude-sonnet-4\tClaude Sonnet 4\n";
        assert_eq!(parse_agy_models(output), vec!["gemini-2.5-pro", "claude-sonnet-4"]);
    }

    #[test]
    fn rejects_empty_or_nul_command() {
        let path = OsStr::new("/usr/bin");
        assert!(resolve_command_in("", path).is_err());
        assert!(resolve_command_in("   ", path).is_err());
        assert!(resolve_command_in("claude\0bad", path).is_err());
    }

    #[test]
    fn rejects_missing_absolute_command() {
        assert!(resolve_command_in("/nonexistent/storyagent-cli-missing", OsStr::new("/usr/bin")).is_err());
    }

    #[test]
    fn parses_cli_versions() {
        assert_eq!(parse_cli_version("2.1.45 (Claude Code)\n"), Some("2.1.45".into()));
        assert_eq!(parse_cli_version("codex-cli v0.44.0\n"), Some("0.44.0".into()));
        assert_eq!(parse_cli_version("   \n"), None);
    }

    #[test]
    fn parses_top_level_toml_strings() {
        let text = "# comment\nmodel = \"gpt-5\"\nmodel_catalog_json = 'models.json'\n[section]\nmodel = \"ignored\"\n";
        assert_eq!(parse_toml_string(text, "model"), Some("gpt-5".into()));
        assert_eq!(parse_toml_string(text, "model_catalog_json"), Some("models.json".into()));
        assert_eq!(parse_toml_string(text, "missing"), None);
    }

    #[test]
    fn discovers_claude_models_from_settings_and_env() {
        let settings = ClaudeSettings {
            model: Some("custom-main".into()),
            env: Some(BTreeMap::from([("ANTHROPIC_SMALL_FAST_MODEL".into(), "custom-fast".into())])),
            model_picker: None,
        };
        let models = claude_models_from(settings, [("ANTHROPIC_DEFAULT_OPUS_MODEL".into(), "custom-opus".into())].into_iter());
        assert!(models.contains(&"custom-main".into()));
        assert!(models.contains(&"custom-fast".into()));
        assert!(models.contains(&"custom-opus".into()));
        assert!(!models.contains(&"sonnet".into()));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn shell_env_script_round_trips_exported_variables() {
        let output = Command::new("/bin/sh")
            .args(["-c", SHELL_ENV_SCRIPT])
            .env("STORYAGENT_TEST_VAR", "hello=world")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .await
            .unwrap();
        assert!(output.status.success());
        let parsed = parse_login_shell_env(&output.stdout).expect("expected parsed env");
        assert_eq!(parsed.get(OsStr::new("STORYAGENT_TEST_VAR")), Some(&OsString::from("hello=world")));
    }

    #[cfg(unix)]
    #[test]
    fn filters_shell_internals_from_inherited_env() {
        assert!(should_inherit_shell_env(OsStr::new("HTTPS_PROXY")));
        assert!(should_inherit_shell_env(OsStr::new("ANTHROPIC_API_KEY")));
        assert!(!should_inherit_shell_env(OsStr::new("PATH")));
        assert!(!should_inherit_shell_env(OsStr::new("CLAUDECODE")));
        assert!(!should_inherit_shell_env(OsStr::new("NO_COLOR")));
    }
}
