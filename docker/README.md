# LabWired in one Docker image

The board viewer, the `labwired` command and ngspice.

## The viewer

```sh
curl -O https://raw.githubusercontent.com/manupawickramasinghe/labwired-core/main/compose.yaml
docker compose up -d
```

Or only to try it, without a file: `docker run --rm -p 8080:8080 ghcr.io/manupawickramasinghe/labwired:edge`. Stop that with Ctrl+C.

Open <http://localhost:8080>. With `compose.yaml` it starts by itself after a restart of the computer.

To open it from other devices on your network, start it with `LAN=0.0.0.0 docker compose up -d`, then use this computer's address, such as `http://192.168.1.9:8080`. `PORT=9000` picks another port.

Update with `docker compose pull && docker compose up -d`. Stop with `docker compose down`.

## The command line, also for CI

The current folder is `/work` in the container:

```sh
docker run --rm -v "$PWD:/work" ghcr.io/manupawickramasinghe/labwired:edge test --script my-test.yaml
```

It exits with 0 only when every check in the script passes. Circuits with `adapter: ngspice` work without installing anything else.

## Good to know

- `edge` is the newest version of `main`. Releases will get their own tags.
- Intel and AMD computers only for now, not ARM ones such as a Raspberry Pi.
- The container runs as an ordinary user and writes only to `/tmp`. To keep a test's output, add `-u "$(id -u):$(id -g)"` and an `--output-dir` below `/work`.
- To build it yourself: `docker compose build`. That needs about 8 GB of memory.
