# Put it on a server

So that other people can reach it, and it stays up when you're not there. You need:

- a server of its own running Ubuntu or Debian, and a login on it that can use `sudo`
- a domain name that already points at the server, such as `recipes.example.com`. A path under a site you have, like
  `https://example.com/recipes`, doesn't work
- ports 80 and 443 open to the internet. If the server's own firewall is on (`sudo ufw status` says so), open them with
  `sudo ufw allow 80,443/tcp`

Log in to the server and paste one block at a time. Look for errors before the next one.

**1. Get Node and Caddy.** Node runs sallimmang. Caddy stands in front of it and does https, certificate included.

```
sudo apt update
sudo apt install -y curl gpg nano openssl debian-keyring debian-archive-keyring apt-transport-https
curl -fsSL https://deb.nodesource.com/setup_24.x -o nodesource_setup.sh
sudo bash nodesource_setup.sh
sudo apt install -y nodejs
```

```
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

Those are [NodeSource's](https://github.com/nodesource/distributions) and [Caddy's](https://caddyserver.com/docs/install)
own packages, so `sudo apt upgrade` keeps both up to date.

**2. Get sallimmang** into `/opt/sallimmang`, with a user of its own to run it and a folder for the nightly copies.

```
curl -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin sallimmang
sudo install -d -o "$USER" /opt/sallimmang
sudo install -d -o sallimmang -g sallimmang -m 700 /var/backups/sallimmang
tar -xf sallimmang.tar.gz -C /opt/sallimmang --strip-components=1
(cd /opt/sallimmang && npm install --omit=dev)
```

**3. Make the admin password.** This writes a random one to a file only `root` can read, and shows it. Keep it
somewhere safe.

```
sudo sh -c 'umask 077; echo "SALLIMMANG_PASSWORD=$(openssl rand -base64 18)" > /etc/sallimmang.env'
sudo cat /etc/sallimmang.env
```

**4. Keep it running.** This starts it now and after every reboot, and again 5 seconds after it stops by itself.

```
sudo tee /etc/systemd/system/sallimmang.service > /dev/null <<'END'
[Unit]
Description=sallimmang
After=network.target

[Service]
User=sallimmang
WorkingDirectory=/opt/sallimmang
ExecStart=/usr/bin/node src/main.ts
EnvironmentFile=/etc/sallimmang.env
Environment=SALLIMMANG_DB=/var/lib/sallimmang/sallimmang.sqlite
Environment=SALLIMMANG_COPY_TO=/var/backups/sallimmang
StateDirectory=sallimmang
StateDirectoryMode=0700
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
END
sudo systemctl daemon-reload
sudo systemctl enable --now sallimmang
```

**5. Open it to the world.** First type this line, with your own domain name in place of `recipes.example.com`, and
press Enter:

```
DOMAIN=recipes.example.com
```

Then paste this, as it is:

```
sudo tee /etc/caddy/Caddyfile > /dev/null <<END
${DOMAIN:?type the DOMAIN= line first} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3000
}
END
sudo mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nRestart=always\nRestartSec=5\n' | sudo tee /etc/systemd/system/caddy.service.d/restart.conf
sudo systemctl daemon-reload
sudo systemctl reload caddy
```

The lines after `END` bring Caddy back if it stops by itself too, which its package doesn't do.

Now open `https://recipes.example.com/admin`, with your domain in it, from your own computer. Log in with the password
from step 3. The first time can take a
minute while Caddy gets the certificate. If the page doesn't come, the reason is in the last lines of one of these:

```
sudo journalctl -u caddy -n 30
sudo journalctl -u sallimmang -n 30
```

Your editors don't need that password. Add each of them [under **People**](using.md#a-login-for-everybody), from that address, and
send them the link you get.

## Change the password or a setting

```
sudo nano /etc/sallimmang.env
```

The password is what comes after `SALLIMMANG_PASSWORD=`. Letters, numbers and dashes are safe in it. Other
[settings](#settings) go in the same file, one per line. Save, then:

```
sudo systemctl restart sallimmang
```

If you're changing the password because somebody left who knew it, take them out [under **People**](using.md#a-login-for-everybody)
too, and look at what was made with the server password under **Tokens**. A token they copied still works until you delete it.

## The copies on a server

A copy goes into `/var/backups/sallimmang` when it first starts and every night after, the last seven, at 3 by the
server's clock. **They're on the same disk as your data,** so take one somewhere else now and then:

```
sudo ls /var/backups/sallimmang
sudo install -o "$USER" -m 600 /var/backups/sallimmang/sallimmang-2026-12-24-0300.sqlite .
```

with a name from the list. Then fetch it from your own computer:
`scp you@recipes.example.com:sallimmang-2026-12-24-0300.sqlite .`

To put a copy back, or to bring the file you already have on your own computer (make it with `npm run copy` there, and
send it over with `scp`), call it `back.sqlite` and run this where it is:

```
sudo systemctl stop sallimmang
sudo rm -f /var/lib/sallimmang/sallimmang.sqlite-journal
sudo install -o sallimmang -g sallimmang -m 600 back.sqlite /var/lib/sallimmang/sallimmang.sqlite
sudo systemctl start sallimmang
```

Then look under **People** and **Tokens** before you do anything else:
[what a copy brings back](data.md#after-you-put-a-copy-back).

## Update it on a server

**To hear there's a new one,** sign in to GitHub and press **Watch**, **Custom**, **Releases** on [sallimmang's page](https://github.com/geumul/sallimmang).
Without an account, give a feed reader `https://github.com/geumul/sallimmang/releases.atom`. sallimmang doesn't check by itself.

Read [CHANGES.md](../CHANGES.md) first. This stops it, makes a copy, puts the newest release over the old one and starts
it again:

```
curl -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
sudo systemctl stop sallimmang
sudo -u sallimmang SALLIMMANG_DB=/var/lib/sallimmang/sallimmang.sqlite node /opt/sallimmang/src/copy.ts /var/backups/sallimmang
tar -xf sallimmang.tar.gz -C /opt/sallimmang --strip-components=1
(cd /opt/sallimmang && npm install --omit=dev)
sudo systemctl start sallimmang
```

The copy it made is called `sallimmang-copy-…` and is never thrown away for you. If CHANGES.md says your file gets a
new layout, that copy is your way back.

## Another proxy

nginx or anything else does too. It has to do https, send everything on to `http://127.0.0.1:3000` with the `Host` it
got and `X-Forwarded-Proto` (Caddy does by itself; in nginx, `proxy_set_header X-Forwarded-Proto $scheme;`), and let 62 MB through for pictures (nginx stops at 1 MB unless you set `client_max_body_size`).

## Settings

Set these the same way as the password in the [Quickstart](../README.md#quickstart), before you start it.

| Setting | Without it | What it does |
| --- | --- | --- |
| `SALLIMMANG_PASSWORD` | doesn't start | The admin's password. |
| `PORT` | `3000` | The port it listens on. |
| `SALLIMMANG_HOST` | `127.0.0.1` | Who can reach it. As it is, only this machine. `0.0.0.0` is every machine that can reach yours. |
| `SALLIMMANG_DB` | `sallimmang.sqlite` in this folder | The file with everything in it. |
| `SALLIMMANG_COPY_TO` | no copies | A folder that's there already. Every night a copy of the file goes into it, see [Your data is one file](data.md). |
| `SALLIMMANG_COPY_HOUR` | `3` | The hour for that, from 0 to 23, on this machine's clock. |
| `SALLIMMANG_URL` | the address your script asked at | Where your website's visitors reach sallimmang, like `https://cms.example.org`. Set it if your site reads the API at another address, such as `http://127.0.0.1:3000`, or the pictures in formatted text don't load for them. |

**On a server,** they go in a file, see [Change the password or a setting](#change-the-password-or-a-setting).

### The clock

The nightly copy, and entries that go out at a time (**Publish later**), go by the clock of the machine sallimmang runs on. A server is often on UTC, and then
06:00 is one in the night in New York. The page that asks for the time says what that clock says now. To put sallimmang on yours, whatever
the machine is on, set `TZ` like the settings above, to a place from
[this list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones): `TZ=America/New_York`. Then restart it. An entry that had
a time already goes out at the moment that was meant when it was picked, so its page may show another hour.
