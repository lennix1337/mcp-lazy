# mcp-lazy

[![CI](https://github.com/lennix1337/mcp-lazy/actions/workflows/ci.yml/badge.svg)](https://github.com/lennix1337/mcp-lazy/actions/workflows/ci.yml)

**Your MCP servers start when an agent uses them, not when a session opens.**

Every agent session starts every stdio MCP server in its configuration, and most sessions never call most of them. `mcp-lazy` stands in front of a server. It answers `initialize` and the tool, resource and prompt lists from a small cache, starts the real server on the first call, and stops it after some idle time.

| One idle session on Windows | Direct | Behind `mcp-lazy` |
|---|---:|---:|
| [GeneXus MCP](https://github.com/lennix1337/Genexus18MCP), through `npx` | about 230 MB, 3 s to open | 7 MB, 13 ms |
| Plane MCP (Python) | about 130 MB, 3 s to open | 7 MB, 11 ms |

On Linux an idle `mcp-lazy` takes about 1 MB. While idle it uses no CPU.

It is one native program with no runtime to install, written in [Blood](https://github.com/anomalyco/blood). It is not related to the npm package of the same name, which reduces context tokens.

## Install

There are no prebuilt binaries yet. The build script downloads the pinned Blood compiler, checks its checksum, builds, runs the tests and installs to `~/.local/bin`.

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

## What to expect

- **The first session with a new command starts the server**, because there is nothing to answer from yet. Later sessions open from the cache.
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
