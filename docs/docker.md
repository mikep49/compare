# Compare on a server

Compare can run on a server in Docker, to use from any browser on your network. It compares the same files as the Windows app, in the same way.

- [Starting it](#starting-it)
- [Settings](#settings)
- [Who can use it](#who-can-use-it)
- [Behind a reverse proxy](#behind-a-reverse-proxy)
- [Updating](#updating)
- [What's different from the Windows app](#whats-different-from-the-windows-app)
- [What happens to your files](#what-happens-to-your-files)

## Starting it

You need [Docker](https://docs.docker.com/engine/install/). There's a ready-made image for Intel and AMD servers and for 64-bit ARM ones, such as a Raspberry Pi.

With Compose, get [`compose.yaml`](../compose.yaml) and start it:

```
mkdir compare
cd compare
curl -O https://raw.githubusercontent.com/mikep49/compare/main/compose.yaml
docker compose up -d
```

Or without Compose:

```
docker run -d --name compare --restart unless-stopped -p 8090:8080 --read-only ghcr.io/mikep49/compare
```

Then open `http://your-server:8090`. Compare starts again by itself when the server restarts. `docker compose down`, or `docker rm -f compare` without Compose, stops and removes it.

To build the image yourself instead:

```
git clone https://github.com/mikep49/compare.git
cd compare
docker compose up -d --build
```

## Settings

With Compose, put these in a file called `.env` next to `compose.yaml`, then run `docker compose up -d` again:

| Setting | Default | What it does |
| --- | --- | --- |
| `COMPARE_PORT` | `8090` | The port to open Compare at |
| `MAX_FILE_MB` | `200` | The largest file to compare, in MB. A file is read in memory and can take several times its size there, so raise this only if the server has room. The Files workspace has no limit. |

With `docker run`, change the port in `-p 8090:8080` and add `-e MAX_FILE_MB=500`. Run without Docker (`npm install`, then `npm run serve`), it takes `PORT`, `HOST` and `MAX_FILE_MB`.

## Who can use it

**Compare has no login.** Anyone who can reach the port can use it, though nobody can see anyone else's files. Docker opens the port to your whole network, also past a firewall such as `ufw`.

Don't put it on the internet as it is. Use a VPN, or a reverse proxy that asks for a login and uses HTTPS. To let only a proxy on the same server reach it, change the port in `compose.yaml` to `'127.0.0.1:8090:8080'`.

## Behind a reverse proxy

A proxy can give Compare a name of its own or a folder of a site. Proxies often limit how large an upload can be, so raise that limit. For nginx:

```nginx
location /compare/ {
    proxy_pass http://127.0.0.1:8090/;   # both lines end in a slash
    client_max_body_size 0;              # the default is 1 MB
    proxy_request_buffering off;         # passes large files on as they come in
    proxy_read_timeout 300s;
}
```

## Updating

In the folder with `compose.yaml`:

```
docker compose pull
docker compose up -d
```

If you build the image yourself, run `git pull` and `docker compose up -d --build` instead. Without Compose, run `docker pull ghcr.io/mikep49/compare`, then `docker rm -f compare`, and start it again as above.

`latest` is always the newest release. To stay on one version, name it, such as `ghcr.io/mikep49/compare:1.6.0`.

## What's different from the Windows app

- **Opening files**: drop them on the page or use **Open file**. There's no *Send to* menu, and the page can't open files that are on the server itself.
- **Exports** go to your browser's downloads.
- **Alt+1 to Alt+4** switch workspaces, as browsers use Ctrl+1 to Ctrl+4 for their tabs. Ctrl+Plus, Ctrl+Minus and Ctrl+0 are the browser's own zoom.
- **Reloading or closing the page** clears what you were comparing. Your theme, views and options are remembered, per browser.
- **Updates** are up to you; see [above](#updating).

It needs a recent version of Chrome, Edge or Firefox. Safari hasn't been tested.

## What happens to your files

A file you open is sent to your server, read there in memory, and sent back as text and formatting. It's never written to disk or logged, and it's gone from the server once it's been read. The comparing itself happens in your browser. The server doesn't contact anything on the internet.

The container runs as a user without rights, on a file system it can't write to.
