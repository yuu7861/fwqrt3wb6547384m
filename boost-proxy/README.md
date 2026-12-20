# Boost Proxy V4

Minecraft Bedrock MITM proxy for Lifeboat. Same architecture as Meteor:
connection handling, Microsoft auth with token caching, resource-pack
injected HUD (watermark + arraylist), and modules.

## Modules
- **Disabler** — Lifeboat anti-cheat bypass (`.disabler on/off`)
- **CreativeFly** — double-tap jump to fly (`.cfly on/off/speed <n>`)
- **NoFall** — no fall damage, Y-spoof (`.nofall on/off`)
- **Arraylist** — live HUD module list (`.arraylist on/off`)

Built-in commands: `.help`, `.info`, `.modules`

## Setup (VPS)

```
cd boost-proxy
npm install                 # also patches bedrock-protocol loginVerify
node scripts/build-pack.js  # builds boost_pack.zip
node proxy.js               # or: pm2 start proxy.js --name boost-proxy
```

Players connect to the VPS IP on port **19132**.

## First connection
First time a player joins they download the HUD pack and get kicked with a
"reconnect" message — that's expected. They reconnect and they're in.

Each Microsoft account signs in once via device code (shown on join), then the
token is cached in `auth_tokens/`.

## Firewall (important)
The host firewall must allow:
- **Inbound UDP 19132** (players connecting in)
- **Inbound UDP 1024-65535** (return traffic from Lifeboat — stateless firewalls
  drop this otherwise, which makes joins hang after the resource pack)

## Config
Everything (brand, colors, MOTD, target server, watermark, join message) is in
`config.json` under the `theme` block. After changing the watermark, rerun
`node scripts/build-pack.js`.

Target server: `config.json` -> `destination.host` (default `play.lbsg.net`).
