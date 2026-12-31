# mcp-lazy

[![CI](https://github.com/lennix1337/mcp-lazy/actions/workflows/ci.yml/badge.svg)](https://github.com/lennix1337/mcp-lazy/actions/workflows/ci.yml)

**Your MCP servers start when an agent uses them, not when a session opens.**

[![A drop sleeps in the wire between an agent and its MCP server. A tool call wakes it, it starts the server, brings the answer back and falls asleep again.](film/loop.webp)](film/film.mp4)

<sub>Click for the version with sound. The film is [a Blood program too](film/).</sub>

Every agent session starts every stdio MCP server in its configuration, and most sessions never call most of them. `mcp-lazy` stands in front of a server. It answers `initialize` and the tool, resource and prompt lists from a small cache, starts the real server on the first call, and stops it after some idle time.

| One idle session on Windows | Direct | Behind `mcp-lazy` |
|---|---:|---:|
| [GeneXus MCP](https://github.com/lennix1337/Genexus18MCP), through `npx` | about 230 MB, 3 s to open | 7 MB, 13 ms |
| Plane MCP (Python) | about 130 MB, 3 s to open | 7 MB, 11 ms |

On Linux an idle `mcp-lazy` takes about 1 MB. While idle it uses no CPU.

It is one native program with no runtime to install, written in [Blood](https://github.com/anomalyco/blood). It is not related to the npm package of the same name.

## Install

With npm, on Linux (x86-64 or arm64) and Windows (x86-64):

```sh
npm install -g @lennix1337/mcp-lazy
```

The package carries the native program and runs no install script. On Linux with Node 22.15 or newer, the program replaces the Node process that starts it. On Windows that Node process stays open beside it; to avoid its memory, use the binary below.

Without npm, download the binary for your system from the [latest release](https://github.com/lennix1337/mcp-lazy/releases/latest), check it against `SHA256SUMS` and put it on your `PATH` as `mcp-lazy` (`mcp-lazy.exe` on Windows). On Linux, also run `chmod +x` on it.

### From source

The build script downloads the pinned Blood compiler, checks its checksum, builds, runs the tests and installs to `~/.local/bin`.

Linux (x86-64 or arm64), with Clang 16 or newer and Node 24:

```sh
git clone https://github.com/lennix1337/mcp-lazy && cd mcp-lazy && ./build.sh --install
```

Windows (x86-64), with the Visual C++ Build Tools, Clang 16 or newer, and Node 24:

```powershell
git clone https://github.com/lennix1337/mcp-lazy; cd mcp-lazy; ./build.ps1 -Install
```

## Use

Put `mcp-lazy` and `--` before the command your client already runs. Keep the environment, folder and timeouts as they are.

```json
{
  "mcpServers": {
    "plane": {
      "command": "mcp-lazy",
      "args": ["--", "uvx", "plane-mcp-server", "stdio"],
      "env": { "PLANE_API_KEY": "..." }
    }
  }
}
```

On Windows a `.cmd` file needs its shell: `["--", "cmd", "/d", "/c", "npx.cmd", "-y", "some-mcp@latest"]`.

| Option, before `--` | Default | Meaning |
|---|---:|---|
| `--idle-min N` | 10 | Minutes without a call before the server is stopped. |
| `--request-timeout-min N` | 5 | Minutes a call may take before it gets an error. |
| `--on-demand-tools` | off | Shows the model two tools instead of the whole list. See below. |

## Fewer tokens: `--on-demand-tools`

A client that puts every tool definition in the prompt pays for all of them on every request. With this option it sees only two tools: `describe_tools`, whose description names the real ones, and `call_tool`. The model reads the names, asks for the definition it needs, and calls it.

Measured on the 47 tools of two real servers, with 12 tasks per run:

| Input tokens per task | Whole list | `--on-demand-tools` | Tasks done right |
|---|---:|---:|---|
| Claude Sonnet | 92,000 | 15,000 | 24 of 24 in both |
| Claude Haiku | 110,000 | 17,000 | 36 of 36, and 24 of 24 |

Each task takes about one more model turn, 1 to 2 seconds.

- **Turn it on only where the client loads every definition.** Claude Code, Codex and others already defer tools on their own. There it saves nothing and adds a step.
- **It is per server.** Large lists gain; for a handful of small tools, leave it off.
- **The client sees one tool, `call_tool`.** Permission rules by tool name, and hints such as read-only, no longer tell the real tools apart. Leave it off for a server whose dangerous tools you approve one by one.
- **A wrong guess does not reach the server.** An unknown name returns the names. A missing required argument, or one the tool does not have, returns the definition. Before this check Haiku got 46 of 48 right.
- A server that sends its list in pages keeps its own list.
- Results pass through untouched, images and errors included.
- It does not touch the output of shell commands, which is what tools such as `rtk` shorten.

## What to expect

- **The first session with a new command starts the server**, because there is nothing to answer from yet. Later sessions open from the cache.
- **Protocol 2026-07-28 works too.** `server/discover` and requests without `initialize` reach the server, and discovery and lists are cached like the older ones (for one set of client capabilities), whatever their `ttlMs`. `subscriptions/listen` is acknowledged, with no notifications promised.
- **The first call of a session waits for the server to start.** Calls that arrive meanwhile share that one server.
- **An idle stop discards the server's session state**, such as an open project or a subscription. Raise `--idle-min` for servers that hold state.
- **Nothing is replayed.** If the server dies during a call, that call gets an error, since it may already have had its effect. The next call starts the server again.
- **An updated server refreshes its lists.** When the server that starts reports another version, the cached lists are replaced and the client gets `list_changed`. If only the server's configuration changed, delete `~/.cache/mcp-lazy`.
- **Nothing is left behind.** Ending `mcp-lazy` ends the server and everything it started: a process group on Linux, a job object on Windows. On Windows this holds even when `mcp-lazy` is killed.
- **A server that shares one background process between sessions does not belong behind it**, for that same reason.
- The cache is keyed by a hash of the command and its arguments. It does not contain arguments, environment variables or call results.
- It speaks stdio only. macOS is not supported yet.

## How it is built

`src/` holds the protocol and is the same everywhere. `linux/` and `windows/` hold the only part that differs: starting a process, its pipes, and the loop that waits on them. `test/` runs the built program against a small fake server.

## License

MIT
