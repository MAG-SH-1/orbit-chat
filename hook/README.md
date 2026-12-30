# Orbit Chat hook

`orbit_msg.c` is the stateless hook installed on the app account. It accepts only `Invoke` transactions with one of these operations:

- `REG`: a `Blob` containing a 32-byte X25519 public key, a 1,184-byte ML-KEM-768 public key and an optional nickname of up to 24 bytes. The hook checks the blob size and nickname characters and rejects memos.
- `DEL`: exactly one canonically framed `OCD` memo containing an encrypted deletion marker. Public recipient parameters, a blob and extra hook parameters are rejected.

Other operations are rejected. The hook does not read or write hook state. Direct message transactions go to recipient wallets and do not invoke it.

## Build

From the repository root:

```sh
npm ci
node hook/build.mjs
```

The build uses `hooks-compiler` 0.2.0 with `-O2` and the headers in `hook/hookapi/`. The compiler may download its toolchain on first use. It writes `hook/orbit_msg.wasm` (1,535 bytes in the current snapshot) and prints its size and hash.

## Install

```sh
node hook/upgrade-stateless.mjs
node hook/upgrade-stateless.mjs --execute
```

The first command simulates installation; the second replaces the hook on the existing testnet app and deletes any old hook state in its namespace. It uses the local, ignored `testnet-wallets.json`. `hook/deploy-result.json` contains public metadata used by the PWA build. `hook/deploy-and-test.mjs` is the legacy initial deployment script; do not use it to update the current app.
