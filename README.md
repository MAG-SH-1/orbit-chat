# Orbit Chat

Orbit Chat is an end-to-end encrypted messenger for Xahau, available as an installable progressive web app (PWA). Both the application code and the encrypted messages live on the Xahau ledger. The browser app is a single bundled HTML page, published through xahauwin AppLoader across several chunk accounts. Messages are encrypted on the sender's device and sent as Xahau transactions. There is no messaging server.

The app is live on **Xahau mainnet**: [open Orbit Chat](https://orbitchat.cloud/).

| Network | Website | xahauwin | Network ID |
| --- | --- | --- | --- |
| **Mainnet** | [orbitchat.cloud](https://orbitchat.cloud/) | [Mainnet webapp](https://xahauwin.com/account/roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf#webapp) | 21337 |
| **Testnet** | [orbitchat.cloud/testnet/](https://orbitchat.cloud/testnet/) | [Testnet webapp](https://testnet.xahauwin.com/account/rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo#webapp) | 21338 |

| Network | App account | Manifest account | Official public group | Chunks |
| --- | --- | --- | --- | --- |
| Mainnet | [roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf](https://xahauwin.com/account/roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf) | [rDs5aqki7rtkAMdFtiFTp8MfsnHxdRq8t2](https://xahauwin.com/account/rDs5aqki7rtkAMdFtiFTp8MfsnHxdRq8t2) | rBmiQx9U6iXcWDHu8DRJpUrmzy5itceAus | 40 |
| Testnet | [rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo](https://testnet.xahauwin.com/account/rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo) | [rMZrMvDhxBAeK9D74jFun9QEKfYJNbhRnH](https://testnet.xahauwin.com/account/rMZrMvDhxBAeK9D74jFun9QEKfYJNbhRnH) | r4djMiKF9v5at26HcMhsPfawheRTEmdYcz | 40 |

The two networks are separate deployments. Mainnet transactions use real XAH.

See also the [documentation page](https://orbitchat.cloud/docs/). The website loader is in [MAG-SH-1/orbit-chat-site](https://github.com/MAG-SH-1/orbit-chat-site).

**Status:** Orbit Chat has not been independently security-audited. It is still under active development. The plan is to hold a community vote and then black-hole the app, manifest and chunk accounts, so that no one can change the published app code. Those accounts have not been black-holed yet.

## Features

- **Direct messages.** End-to-end encrypted text messages, with replies.
- **Groups.** Public and private groups, with admin, moderator and member roles. Users can join through an invitation, an invite link or QR code, an approved join request, or the public catalog.
- **Pins.** Pin chats and groups locally. Group admins and moderators can pin messages for the whole group.
- **Polls and @mentions** in groups.
- **Profiles.** Optional public nicknames displayed as **nick·xx**, where xx is the last two characters of the address, plus NFT, Gravatar or generated avatars.
- **Encryption choice.** **Saved history** is the default for direct messages, so history can be recovered on another device with the chat wallet. **Enhanced security**, using the Double Ratchet, is opt-in.
- **XAH payments and tips**, with payment notices shown in the conversation.
- **Themes.** Choose **Космос / Cosmos** (default), **Светлая / Light**, or **Тёмная / Dark** in **Wallet → Wallet & Settings → Theme**. The choice is saved only on this device.
- **Optional add-ons:** [push notifications](#push-notifications) and [on-device translation](#on-device-translation).

| Chat list | Hidden chats |
| --- | --- |
| ![Orbit Chat list](docs/chat.png) | ![Expanded hidden chats](docs/hidden-chats.png) |

## Architecture

```text
orbitchat.cloud (GitHub Pages loader) or xahauwin page
  -> AppLoader on the app account (small bootstrap loader)
  -> manifest account lists the compressed app chunks
  -> loads compressed app chunks from chunk accounts
  -> verifies SHA-256, decompresses and runs Orbit Chat

Xaman (main wallet)
  -> signs AccountSet binding: main address + encrypted chat-wallet key

Browser chat wallet
  -> REG / DEL Invoke transactions -> app account hook
  -> encrypted direct message Invoke transactions -> recipient wallet
  -> encrypted group Invoke transactions -> group account

Login and live updates
  -> account_tx and WebSocket from public Xahau RPC nodes -> decrypt locally

Optional push notifications
  -> /notify/ page -> Cloudflare subscription storage
  -> Cloudflare Worker cron scans public ledger transactions every 2 minutes
  -> Web Push alert without message text

Optional translation
  -> download verified Bergamot runtime and models
  -> translate decrypted text locally in WebAssembly
```

- **Publishing.** The built HTML is compressed with gzip/Zopfli and encoded into chunks of at most 4,096 bytes. Each chunk is stored as the `AppLoader` field of a chunk account. The app account stores a small bootstrap loader that points to the manifest account and contains the content hash. The manifest account lists the chunk accounts in order, so adding chunks does not grow the bootstrap loader. The loader reassembles the chunks, checks the SHA-256 hash of the compressed data, decompresses it and runs the app only if the hash matches. The website keeps the last verified version cached. Each network currently uses 39 chunk accounts (`pwac1`–`pwac39`); see `pwa/mainnet-config.json` and `pwa/manifest.json` (testnet).
- **Wallets.** On mainnet, users can sign in only with Xaman. The app creates a separate Ed25519 chat wallet in the browser, protected by a password and an encrypted copy on the ledger. Only the testnet also offers creating or importing a standalone Ed25519 wallet key. Only Ed25519 keys are supported. The user activates the wallet by sending it XAH; the app recommends 1.5 XAH, of which 1 XAH remains as the account reserve.
- **Registration.** A `REG` transaction to the app account publishes the user's X25519 and ML-KEM-768 public keys and an optional public nickname. Publishing another registration changes or removes the nickname.
- **Messages.** Each message is a signed `Invoke` transaction sent directly to the recipient's wallet, with the encrypted envelope in an `OC1` memo. A handshake also carries the ML-KEM ciphertext in `Blob`. The first Saved history message additionally carries the same ML-KEM secret sealed to the sender in an `OCK` memo. Legacy archive copies use an `OCA` memo.
- **Loading chats.** At login the app reads the user's own transaction history and rebuilds the chat list. Public encryption keys for a known address are read from that address's history. Nickname search runs only when requested and scans up to three recent pages of the app account's history.
- **Hook.** `hook/orbit_msg.c` validates `REG`, `DEL` and public group catalog `GRP` transactions sent to the app account and rejects other operations. It stores no hook state. Direct messages do not execute this hook; the client discards malformed messages and messages it cannot decrypt.

### Repository layout

| Path | Contents |
| --- | --- |
| `pwa/src/app.js` | User interface, wallet login, ledger synchronization, chat management |
| `pwa/src/crypto.js` | Saved history pair keys, hybrid handshake, Double Ratchet and group Sender Keys |
| `pwa/src/groups.js` | Group creation, synchronization, membership and public catalog |
| `pwa/src/xamanauth.js`, `pwa/src/chatbind.js` | Sign in with Xaman and encrypted chat-wallet bindings |
| `pwa/src/qr.js` | SVG QR code encoder for invite links |
| `pwa/src/archive.js` | Ledger archive, encrypted backup files, deletion markers |
| `pwa/src/xahau.js`, `pwa/src/ripemd160.js` | Wallet derivation, transaction serialization, signing and RPC |
| `pwa/src/directory.js` | Registration and nickname lookup |
| `pwa/src/store.js` | IndexedDB storage with an in-memory fallback |
| `pwa/src/chat-tools.js`, `pwa/src/translation/` | Notifications button, translation UI and locally verified translation runtime |
| `pwa/src/polls.js`, `pwa/src/avatars.js`, `pwa/src/network.js` | Polls and pinned group messages, avatars, network settings |
| `pwa/build.mjs`, `pwa/publish-mainnet.mjs`, `pwa/publish.mjs`, `pwa/republish*.mjs` | App build and publishing scripts |
| `pwa/mainnet-config.json` | Public mainnet app, hook and default-group configuration |
| `pwa/manifest.json`, `pwa/chunks.json` | Public deployment manifest and chunk-account baseline |
| `hook/` | Hook source, compiler headers and deployment scripts |
| `scripts/` | Testnet RPC helpers and AppLoader validation |
| Root `*.py`, `test-crypto-and-codec.mjs`, `reject-live.mjs` | Tests |

## Sign in with Xaman and chat wallets

Open [orbitchat.cloud](https://orbitchat.cloud/) and choose **Sign in with Xaman**. This uses the OAuth 2.0 authorization-code flow with PKCE (S256) and returns the user to orbitchat.cloud. The browser contains only the public XAMAN_API_KEY from pwa/src/xamanauth.js; the Xaman API secret is never included. This is the only sign-in method on mainnet; creating or importing a wallet key remains available only on testnet. On other hosts, selecting Sign in with Xaman opens orbitchat.cloud.

A pending Xaman sign-in expires after 10 minutes. Repeated clicks on the sign-in button are ignored while the browser is opening Xaman. When Xaman returns to Orbit Chat, the authorization code, state and error parameters are removed from the URL before the response is processed, including when verification fails.

1. The main Xahau address returned by Xaman identifies the user. Orbit Chat never receives the main wallet's key.
2. On first use, the user chooses a password of at least eight characters. The browser creates a separate chat wallet and encrypts its key with scrypt and AES-256-GCM. The pending encrypted wallet is saved locally before Orbit Chat shows the **Confirm link in Xaman** link and QR code.
3. The user signs one AccountSet transaction from the main address. Its OCB memo contains the chat-wallet address and the encrypted key. Once the matching binding is validated on the ledger, Orbit Chat continues automatically.
4. The user funds the chat wallet and publishes its encryption keys. Messages are then signed by the chat wallet without Xaman prompts.
5. On another device, the user signs in with the same Xaman account and enters the chat-wallet password to decrypt the latest binding locally.

Clients accept messages claiming a linked identity only when the main address has a valid binding for that chat wallet. The latest binding replaces earlier ones, and a revocation memo disables the binding. **Forgot password: create a new chat wallet** creates a replacement and requires a new binding signature. The new chat wallet has different keys, so it cannot read the old history. Private groups must invite the new chat wallet again. Funds already in the old chat wallet stay there, unless the old wallet is still open on another device and the user moves those funds first.

Xaman signing requests, including binding, revocation, top-up and payments from the main wallet, must be signed by the linked main wallet. They use force_network XAHAU and NetworkID 21337 on mainnet, or XAHAUTESTNET and NetworkID 21338 on testnet. To use testnets in Xaman, enable **Settings → Advanced → Developer mode**, then switch to **Xahau Testnet** with the network switcher at the top right of the home screen.

**Top up chat wallet** requests a fixed 1.5 XAH payment from the linked main wallet to activate a new chat wallet. All in-app top-ups come from that linked main address. After activation, the user can choose 1, 5 or 10 XAH or enter a custom amount greater than 0 and up to 10,000 XAH, with at most six decimal places. Tips and incoming payments for a linked user go to the recipient's main address. **Withdraw to main wallet** sends the chat wallet's balance above its reserve only to the linked main address. The button shows progress while sending. After validation, the app shows the amount sent, the updated balance, a link to the transaction, and a Wallet history entry, or an error if the withdrawal fails. **Close chat wallet**, after confirmation, sends an `AccountDelete` transaction that deletes the chat wallet account and sends its remaining balance, including the reserve and minus the network fee, to the linked main address. This button is shown only when the network enables DeletableAccounts; otherwise the app says it is not available on this network yet. After the deletion is validated, Orbit Chat removes that chat wallet's IndexedDB data and local storage from the current browser and sends a request signed by the chat wallet to delete its notification subscriptions. **Revoke chat wallet binding** asks the main wallet to sign a revocation.

The current device keeps the active chat wallet in browser storage so the user can continue chatting. The **Log out** button removes the active wallet from that browser. The encrypted binding remains public on the ledger, so use a strong password: anyone can try passwords against the encrypted data offline.

## Loading the app

Published mainnet version: c122b4056c21509c. Publishing transaction: CB83B654194A10FAF2198837763DE7629F476BB4A6FB9F70E3D771BDBB6066D1.

The [website loader](https://github.com/MAG-SH-1/orbit-chat-site) fetches the manifest and chunks in parallel from two independent Xahau HTTPS nodes: xahau.network and xahau.org on mainnet, or xahau-test.net and rpc.xahau-test.net on testnet. It opens the app only if their data agrees and the SHA-256 hash matches. If the nodes disagree, the app is not opened. If only one node responds, the loader opens the verified app and shows a warning. The Android app requires agreement between two nodes.

## Cryptography

Cryptographic primitives come from the noble libraries (`@noble/curves`, `@noble/ciphers`, `@noble/hashes`, `@noble/post-quantum`). Ed25519 transaction signing is bundled into the app.

1. **Identity keys.** HKDF-SHA256 derives separate X25519 and ML-KEM-768 identity keys from the wallet's entropy. These are separate from the Ed25519 transaction-signing key.
### Default mode: Saved history

This is the default for direct messages. It does not use the Double Ratchet and does not add archive copies to each message.

- HKDF-SHA256 combines X25519 between the two users' long-term identity keys with a one-time ML-KEM-768 shared secret, which the first message between the pair establishes.
- That first message carries the ML-KEM-768 ciphertext for the recipient and the same secret sealed to the sender's own archive key. Both users can therefore recover the pair key from their wallet key on any device.
- Each message (`OC1`, `v: 2`) is encrypted once with XChaCha20-Poly1305. The per-message key is derived with HKDF from the pair key and a random 24-byte nonce, binding sender and recipient.
- This mode has no forward secrecy: anyone who obtains a user's wallet key can decrypt that user's Saved history messages, which remain on the ledger forever.

### Optional mode: Enhanced security (forward secrecy)

Enable this in Wallet & Settings. It is off by default. Messages use the Double Ratchet (`OC1`, `v: 1`) and add no archive copies.

2. **Hybrid handshake.** The sender combines static and ephemeral X25519 shared secrets with an ML-KEM-768 shared secret using HKDF-SHA256. The derivation binds the sender and recipient addresses. The handshake carries the sender's ephemeral public key and the ML-KEM ciphertext.
3. **Double Ratchet.** After the handshake, a Signal-style Double Ratchet advances separate sending and receiving chains. A new X25519 exchange refreshes the root key when replies arrive. Used message keys are discarded. Up to 64 skipped messages can be retained for out-of-order delivery.
4. **Message encryption.** Each message uses XChaCha20-Poly1305 with a random 24-byte nonce. The ratchet header is authenticated as additional data.
5. **New devices.** A device without existing ratchet state starts a new handshake with its first message.

The initial handshake includes post-quantum protection. Subsequent Double Ratchet DH steps use X25519. Ledger archives and backup files use separate HKDF-derived keys.

## Public and encrypted data

| Public on the ledger | Encrypted or private |
| --- | --- |
| Sender and recipient addresses | Message text, including emoji |
| Transaction time, fee and size | Optional archive copies of sent messages |
| Message type and ratchet header | The peer address inside a chat-deletion marker |
| Registered public encryption keys | Exported history file contents |
| Optional public nickname | Private contact nicknames, unless exported |
| The existence and author of registration and deletion transactions | Wallet key and ratchet state on the device |

Nicknames are optional and are not unique. A public nickname may contain up to 24 bytes of Latin letters, digits, spaces, underscores and hyphens, without leading or trailing spaces. The app displays it with the last two characters of the address.

Local storage is a different boundary: decrypted messages and ratchet state are stored in the browser's IndexedDB, and a remembered wallet key is stored in `localStorage`. Anyone with access to that browser profile or a compromised device may be able to read them.

## History and chat management

At login, the app infers the current mode from the user's latest sent direct message. A local change to the switch applies to the next messages. Switching modes does not change messages already sent.

Saved history messages can be read by both sender and recipient on a new device using only their wallet key. Ratchet message keys are deleted, so a new device cannot generally decrypt earlier Enhanced security messages from the wallet key alone. It still discovers chats and shows a placeholder for unavailable messages.

Other recovery data:

- **Legacy ledger archives.** Earlier versions could attach a separate archive copy to each sent message. The app can still read those copies; new messages do not add them.
- **Export and import.** Wallet & Settings exports the device's sent and received messages, encryption state and hidden chats as data encrypted with a key derived from the wallet. Import it on another device using the same wallet. The embedded xahauwin page supports copying and pasting the backup data. Export and import are free. Stop using the old device after exporting; using the same ratchet conversations on two devices can break decryption.

Opening the app inside the xahauwin page may leave only in-memory storage. Inside xahauwin's sandboxed view, **Notifications** and **Translate in new tab** ask xahauwin to open orbitchat.cloud in a new tab. **Sign in with Xaman** on another host redirects to orbitchat.cloud; use [orbitchat.cloud](https://orbitchat.cloud/) directly to sign in.

## Groups

The creator funds a new Xahau account for each group, sets its regular key to `rrrrrrrrrrrrrrrrrrrrBZbvji`, disables its master key and discards the group's wallet key. The account can then only serve as a destination for group transactions, and the XAH sent to it cannot be recovered. Group members and administrators are recorded in Ed25519-signed group state transactions (`GST`, `OGS` memo), which the app verifies.

Before funding a new group, the app saves its pending setup in local IndexedDB. The group secret and temporary group-wallet key are sealed for the creator. If setup is interrupted, the chats list shows **Setup not finished, Retry**. Retry resumes on the same device, checks earlier transactions, and continues with the same group account without funding it again. The temporary key is removed from the pending setup after the group is complete. Keep the browser's local data until setup finishes.

Group messages are `GMSG` Invoke transactions (`OGM` memo) sent to the group account, so the app reads the group's own `account_tx` history. Each member has a Sender Key chain derived from the group secret, the group address, the key epoch and the sender's address. Messages use XChaCha20-Poly1305 with those values as authenticated data. Removing a member starts a new epoch with a new group secret, which is sent to the remaining members. A removed member can still read messages from earlier epochs whose keys they already have. Group accounts have no hook; the app itself checks signatures and membership.

Every private group key rotation, including a ban or removal and an admin leaving, attaches encrypted recovery copies to the same group-state transaction. The rotating user, every remaining admin, and every remaining moderator can recover the new key from the ledger when signing in on a new device. These recovery copies are included in both history modes. An admin who leaves receives no copy of the new key.

In Saved history mode, invitations and new group secrets are delivered as Saved history direct messages, and the admin's group state includes a copy of the secret sealed to the admin, so the group can be recovered with the wallet key. People who joined only through an invite link need that link again on a new device unless they also received the secret by an invitation.

Four ways to join:

1. **Admin or moderator invitation.** Admins can invite members to any group; moderators can invite members to private groups. An encrypted direct message appears as a card with Accept and Decline buttons, and incoming unanswered invitations appear under **Pending invitations** at the top of the chats list. The app checks that the recipient is registered before adding them. If sending the direct message fails, it retries automatically and checks whether an earlier attempt already reached the ledger. If it still fails, Group Info shows the error and a **Retry** button. Retrying does not publish another membership change if the member was already added.
2. **Invite link or QR code.** The link or QR code contains the group secret. Anyone who gets it can join and read the group. In the embedded xahauwin view, paste the link into **Public groups / Join**.
3. **Join request.** A `JOIN` transaction to the group account, with an optional note encrypted to the admin. An admin or moderator can approve it by sending an invitation, or reject it with a signed group update.
4. **Public catalog.** `GRP` transactions publish public groups to the app account. The catalog loads only when requested. Public group keys are public, so anyone can read those groups.

Every user automatically joins the built-in public general chat **Orbit Chat**: `rBmiQx9U6iXcWDHu8DRJpUrmzy5itceAus` on mainnet (`pwa/mainnet-config.json`) and `r4djMiKF9v5at26HcMhsPfawheRTEmdYcz` on testnet (`hook/default-group.json`). The group keys in those files are intentionally public and are not wallet keys.

### Group roles and leaving

Signed group state contains the existing admins and members lists and an optional mods list. Existing groups without mods continue to work.

| Role | Permissions |
| --- | --- |
| Admin | Manage roles, edit group settings, send invitations, approve or reject join requests, ban or unban non-admin users, and delete the group. |
| Moderator | Ban or unban regular members, approve or reject join requests, and invite members to private groups. Cannot delete the group, change roles, or edit group settings. |
| Member | Send and read group messages. |

Admins change roles from **Roles** in Group Info or from a member's message menu. Group messages and member lists show **Admin** or **Moderator** (**Админ** or **Модератор** when the interface language is Russian); regular members have no role label.

Clients read group transactions in ledger order and verify the signature and the signer's role at that point. Unauthorized group updates, bans, unbans, approvals, closures, and key deliveries are ignored. These are checks in Orbit Chat; the blockchain itself does not prevent a modified client from posting transactions.

Leaving works as follows:

- A regular member of a public group leaves locally, at no cost.
- Every member leaving a private group, and every admin or moderator leaving any group, publishes a signed update removing themselves.
- If the last admin leaves, that same transaction appoints another member as admin. If no other members remain, the only option is to delete the group for everyone.
- When a private group admin leaves, the group key rotates and the new key is sent to the remaining members. This costs one additional direct message per remaining member. When a moderator or regular member leaves a private group, they are removed from the signed state without rotating the key.
- Public groups do not need key rotation because their keys are public.

Ledger action buttons show progress and disable related buttons until the action finishes. A notification above the dialog reports success or an error.

### Recovering a group key

Clients automatically re-read private group history once after updating and recover the user's own sealed copy of a group key, a copy sealed for that user in the rotation Blob, or a key delivered by an encrypted direct message. If the current key is still missing, the group shows **Request key**. This sends an encrypted direct message to each other current admin and moderator. The request appears as a card in the direct chat. An admin or moderator who has the newest key can answer with **Send key**; the card shows a spinner and then **Key sent ✓**. Other users see **Only an admin can answer**. Only current members who are not banned can receive the key this way. Each request and each reply costs a normal message fee.

Changing a member's role does not rotate the key. A promoted or demoted member keeps the keys of all epochs already stored on their device.

The request card shows the group name, avatar and shortened address. Requests from non-members or banned members are marked **not a member – ignored**. The client rechecks roles and membership against the ledger before sending a key. A key delivered by direct message is accepted only if its sender was an admin or moderator when sending and still holds one of those roles, except for the initial key left by an admin who leaves the group.

### Group mentions

Typing @ in a group message opens an autocomplete list of current group members, with avatars, nicknames and shortened addresses. In public groups, the list also includes people who joined or posted there. Selecting a person inserts @nick and stores that person's wallet address in encrypted metadata attached to the group message, distinguishing members with the same nickname. Only current members who are not banned can be newly mentioned.

Mentions are highlighted, and a message mentioning the current user highlights the message itself. An unread mention adds an @ badge to the chat list even when the group is muted. Tapping a mention opens the member's profile.

### Group polls

An admin or moderator opens **+ → Poll** in a group, next to the message field or next to another member's message. The poll has a question, 2–10 different options, a deadline, and either single or multiple choice. The whole poll must fit in one group message. Polls, votes and early closures use the normal group message format and are encrypted with the group key in private groups. Public group content is readable by anyone.

Each member votes by sending a small group message from their own wallet that references the poll's transaction. Clients count the latest valid vote from each account. Members can change their vote before the deadline. Private groups accept votes only from members, administrators and moderators. Public groups are open, so any account that is not banned can vote there. Clients ignore votes from non-members and banned accounts, and votes whose ledger time is at or after the deadline. These rules are enforced by the client; a modified client can still write a transaction to the ledger.

Each client computes counts, percentages and the list of voters from the ledger. A percentage is the share of voters who selected that option, so percentages in a multiple-choice poll can add up to more than 100%. Anyone who can read the group can see who voted for what. Only an admin can close a poll early. At the deadline, or after an early closure, the poll shows **Closed** with final results. Creating a poll, voting, changing a vote and closing a poll each cost a normal group message fee.

### Live updates

The client subscribes through the WebSocket of the selected Xahau network (`wss://xahau.network` or `wss://xahau-test.net`) to validated transactions involving the user's account, every active group account and the app account. On a transaction it synchronizes messages, roles, keys and avatars. It also polls every 20 seconds, including when the WebSocket is disconnected. Returning to the tab, making it visible, or reconnecting triggers a full resynchronization.

Each build embeds a version identifier, and the publisher writes the same identifier into the app account's loader. The client checks that identifier periodically and when returning to the app or reconnecting. If it differs, the banner **New version, tap to update** reloads the app when tapped.

### Group avatars

An admin can change the group avatar in **Group Info** with **Change group avatar**. The choices are a URIToken NFT owned by that admin, a Gravatar, or the default identicon generated from the group address. Each change publishes one signed `GST`. Clients show an NFT only while the admin who selected it still owns it on the ledger; otherwise they show the identicon. For Gravatar, the admin enters an email address and the transaction stores only its hash, never the email itself. Group avatars appear in the chat list, the group header, the public catalog, and invitation cards. Existing groups without an avatar use the default identicon. Members’ clients periodically read new signed group updates and refresh the avatar in the chat list, the open group header, and Group Info. If an avatar image fails to load, the client retries automatically on later refreshes. NFT avatars use the smaller thumbnail when the metadata provides one.

### Group bans and deletion

Group admins and moderators can ban or unban a user from a message's menu (or by long-pressing the message) and from Group Info. A ban publishes a signed `BAN` or `UNBAN` entry to the group account. Clients verify that the signer had the required role at that point. Banned users' past and future messages are hidden for everyone, with an option to reveal them locally. The banned user sees a notice and cannot send through Orbit Chat. In a private group, banning also removes the user and rotates the key in the same transaction.

An admin can delete a group for everyone by publishing a signed `GST` with `closed: true`. Clients remove the group from lists and the public catalog and block sending. A member can delete a group only for themselves with an encrypted `DEL` marker, which persists across devices. This personal marker hides the group; use **Leave group** to remove yourself from its signed state. The only admin must transfer admin rights or delete the group for everyone before leaving. A new admin invitation or rejoining restores it. Rejoining by link or catalog after a personal deletion publishes an encrypted restore marker.

None of these actions removes transactions from the ledger. A modified client can still read or post messages. Closing a group leaves its account reserve frozen.

The initial admins of the mainnet general **Orbit Chat** group are `rGCGLNVMAJyvVxJzh8tQiwScbXSpUbWfzN` and `rMAGjhTxprnejJyePGVpGWoVayfbCrVZKx`, as listed in `pwa/mainnet-config.json`. The initial admin of the testnet general group is the Alice test wallet, `rJyRugfFfuMafspUqCy7uY3zPoYYr9SWWU`.

### Chat order and pinned chats

The official public **Orbit Chat** of each network always appears first in the chat list unless the user hides it. It is not hidden automatically after five days. Unhiding it returns it to the top. Search results retain this order when the matching chats are displayed.

Long-pressing or right-clicking another chat or group opens a menu with **Pin** or **Unpin**. Each visible chat row also has a 📌 button. Pinned chats appear immediately after Orbit Chat, in the order they were pinned, and show a 📌 marker. Unpinning returns a chat to its normal position by recent activity. Pins are stored in the wallet's local IndexedDB on that device, like the mute setting, and do not create ledger transactions.

Group admins and moderators can also pin messages within a group for everyone. These pins are group messages written to the ledger, so pinning or unpinning a message costs a transaction fee. Clients ignore pin actions from other roles.

### Hiding groups

Groups, including the general **Orbit Chat**, have the same Hide/Unhide controls as direct chats. Hidden groups appear together with hidden chats in the collapsible **Hidden chats** list, newest first. A group is automatically hidden after five days without a group message, measured from the ledger time of its last message (or from creation, rejoining, or a manual unhide if later). A new group message brings the group back. Muted groups also return, but without an unread badge. Hiding is stored locally on the device and costs nothing. These messages remain on the ledger.

Mute a group or hide a user's messages locally. This only changes what the app shows on that device; the messages remain on the ledger.

Unread badges appear next to each chat and group, and the Chats tab shows the total, excluding muted groups. Read markers are stored locally and cost nothing. On the first login on a device, existing messages are marked as read.

### Hiding and deleting chats

- **Hide** moves a chat to the collapsible **Hidden chats** list for free. Chats with no sent or received message for five days are hidden automatically, based on ledger time. Unpinned chats are ordered by recent activity, after Orbit Chat and pinned chats. A new message brings a hidden chat back. Manual hide and unhide choices are local to the device.
- **Delete chat** writes an encrypted `DEL` marker to the ledger. The chat disappears from both lists on every device after syncing. Nothing is erased from the ledger. A new sent or received message restores the chat with whatever history the device can read.

### Avatars

In Wallet & Settings, each user can choose an NFT, Gravatar, identicon, or automatic avatar. The choice is public and is saved in one REG transaction using optional AvatarMode and URITokenID HookParameters. REG remains valid without these fields, and the hook does not store avatar state.

For users linked through Xaman, Orbit Chat first looks for an NFT or Gravatar avatar associated with the linked main wallet. If that yields only an identicon, it uses the chat wallet's avatar.

Without an explicit choice, Orbit Chat tries the saved NFT, then Gravatar based on the account's EmailHash, then an identicon generated locally from the wallet address. An explicitly chosen NFT or Gravatar falls back to the identicon if it is unavailable. The app checks NFT ownership on the ledger. Changing the nickname keeps the avatar choice, and changing the avatar keeps the nickname. Avatar lookups are cached until the app is reopened or the current user changes their avatar. Other users may need to reopen the app to see a change.

Each avatar change costs one registration transaction fee. Loading and viewing avatars is free.

## Payments, tips and replies

Use **Send XAH** in Wallet & Settings, on another user's profile, or in a direct chat header. Enter a recipient address or search for a nickname, then enter the amount and an optional destination tag and memo. The confirmation screen shows the amount, network fee, recipient, and balance remaining above the reserve. An unactivated recipient must receive at least the current account reserve (1 XAH on testnet).

Payments, destination tags, payment memos, and tips are public on Xahau. If the recipient is a known Orbit group, the general Orbit Chat account, or an account whose master key is disabled and whose regular key is the black-hole address, the app shows a red warning. Sending then requires checking **I understand the XAH will be lost**.

### Payment notices

Every successful native XAH payment received by the user appears as a system message, whether it is an Orbit Chat transfer, a tip, or a transfer from another wallet. The recipient sees **💸 You received X XAH from …**, the time, and a link to the transaction on xahauwin. Explorer links use https://testnet.xahauwin.com/ on testnet and https://xahauwin.com/ on mainnet. For a tip, the notice also identifies the original message when it is available. The sender sees **💸 You sent X XAH to …** if a direct chat with the recipient exists.

Payments from or to a linked user's main address appear in that user's chat-wallet conversation. Transfers between your own main wallet and your chat wallet appear only in **Wallet history** on the **Wallet** screen, including top-ups such as **⬆ Top-up 1.5 XAH from your main wallet**. They do not create a chat or count as unread.

Incoming payments appear in chronological order in the direct chat with the sender and count as unread. If there is no direct chat, Orbit Chat creates one containing the payment notice; replying there starts a normal encrypted conversation. A new incoming payment also brings back a hidden or deleted chat. An outgoing payment alone does not create a conversation.

These notices are derived from the user's own account history, with a one-time backfill for existing devices, and are therefore restored when signing in on another device. Failed payments, token-only payments, amounts below 0.000001 XAH, and internal application transactions are excluded. Group messages retain their existing tip markers.

### Links in messages

HTTP and HTTPS URLs in direct and group messages become links after the message text is escaped. Other schemes, including javascript: and data:, remain plain text. Tapping a link first shows **External link** and warns: "You are leaving Orbit Chat for an external site. Check the address before you continue." The dialog shows the domain in bold and the full URL, with **Open**, **Cancel** and **Copy link** buttons. Confirming opens a new tab with noopener and noreferrer. Long-pressing a link does not open it. It opens the message menu with **Copy text** and, when the message contains a link, **Copy link**. If the message contains several links, **Copy link** copies the link that was pressed, or the first link when the rest of the message was pressed.

### Copying addresses

Tap a shortened address or the copy icon next to it to copy the full address. This works in Group Info, user profiles, wallet settings, chat headers, and other places that show shortened addresses. Orbit Chat uses the clipboard API, falls back to the browser's copy command if needed, and shows a **Copied** notification.

The **+** next to another user's message opens a small menu with 0.1, 0.5, and 1 XAH and **Custom**. After confirmation, a direct Payment goes to the message author with a public OTP memo identifying the chat and message. Clients read successful tips from the ledger and show the tip under the message. Only users can receive tips.

Long-press a message, or right-click it on desktop, to open its menu. **Copy text** is first and shows a **Copied** notification; **Reply** is second. Any moderation actions follow them.

Replies work in group and direct chats. Tap **↩** next to a message to show a quote above the input, or cancel it with **✕**. The original transaction hash, author name, and a short excerpt are encrypted and authenticated in an optional rp field of the message envelope, using a key derived from that message's key. The main ciphertext keeps its existing format, so older clients ignore the optional field and display the reply text. Tapping a quote scrolls to and highlights the original message when it is loaded.

## Costs

Approximate figures measured on testnet; mainnet uses the same kinds of transactions with real XAH. The wallet queries the fee before signing, and fees vary with transaction size and network load.

| Action | Approximate cost |
| --- | --- |
| Activate a new wallet | Recommended 1.5 XAH; 1 XAH stays locked as reserve |
| Register or update public keys and nickname | One transaction fee, paid in XAH |
| Saved history: first message with key exchange (measured) | 0.001504 XAH (1,504 drops) |
| Saved history: short message (measured) | 0.000150 XAH (150 drops) |
| Enhanced security: first message with key exchange (measured) | 0.001488 XAH (1,488 drops) |
| Enhanced security: short message (measured) | 0.000237 XAH (237 drops) |
| Create a private group, disable its account keys and publish its state (measured) | 1.000919 XAH, including 1.0002 XAH sent to the group account |
| Short group message (measured) | 0.000169 XAH (169 drops) |
| Publish a group to the public catalog (measured) | 0.003638 XAH |
| Delete chat marker (earlier measurement) | About 0.0031 XAH |
| Ban / unban in a public group (measured) | 0.000198 XAH / 0.000200 XAH |
| Ban in a private group | One group-state transaction plus delivery of the new key to remaining members |
| Delete group for everyone or for yourself | Current fee estimate shown in the confirmation dialog |
| Change avatar (measured) | 0.004725–0.004770 XAH, one registration transaction |
| Send XAH (measured) | 0.000041 XAH fee for a payment with destination tag and memo, plus the amount sent |
| Tip a message author (measured) | 0.000157 XAH fee, plus the tip amount |
| Reply in a group (measured) | 0.000421 XAH |
| Reply in a direct chat (measured) | 0.000369 XAH |
| Change a member's role (measured) | 0.000829–0.000866 XAH |
| Ban in a private group and rotate its key (measured) | 0.001182 XAH, plus key delivery to remaining members (0.001741 XAH in the test) |
| Last admin leaves and transfers a private group (measured) | 0.000730 XAH, plus key delivery (0.000407 XAH in the test) |
| Set group avatar to NFT / Gravatar / identicon (measured) | 0.001027 / 0.000921 / 0.000457 XAH |
| Read messages, mark as read, mute, hide/unhide chats, export/import | Free |
| Publish one app chunk or the loader | About 0.0049 XAH per changed account |
| Additional publishing chunk account | About 1 XAH of account reserve, plus funding and fees |

The 31 December 2026 testnet release cost 6.735757 testnet XAH to publish: 6.6 XAH funded six new chunk accounts, and 0.135757 XAH paid transaction fees.

Installing a hook costs substantially more than sending a message; the two hook installations during the direct-delivery change together cost about 1.86 testnet XAH. Combined encoded message and archive memos are limited to 980 bytes by the client, so legacy archived messages have less room for text.

## Push notifications

Push notifications are an optional, separate add-on. The 🔔 **Notifications** button opens [orbitchat.cloud/notify/](https://orbitchat.cloud/notify/), or [orbitchat.cloud/testnet/notify/](https://orbitchat.cloud/testnet/notify/) for testnet. The notifier's service code is kept in a separate private repository.

- The notification page reads the chat address and the list of joined groups (group addresses, names and whether each group is public) from browser metadata. New subscriptions and added accounts must be signed by the chat wallet. The notification page uses the chat wallet key stored in the same browser origin only to sign notification requests locally; it does not send the key to the notification service and does not read messages. For background updates, the service worker uses a separate non-extractable key that the chat wallet authorizes only for notification requests. Existing subscriptions continue to work without any action by the user. Syncing, restoring, unsubscribing and test notifications also require the subscription's authentication secret.
- Cloudflare stores the browser's push subscription (endpoint and Web Push encryption keys), the chat address, notification settings including group addresses and names, the network, a random device identifier and timestamps.
- A Cloudflare Worker cron runs every 2 minutes. It reads public Xahau transactions and sends a Web Push alert. The alert says who sent the message and, for a group, the group's name. It never contains the message text. The service cannot decrypt messages.
- Defaults: direct messages **on**, private groups **on**, public groups **off**. Each can be changed on the notification page.
- **Turn off notifications** unsubscribes the browser and deletes its subscription from the service. The scanner also deletes subscriptions that the push service reports as expired, and subscriptions that have not been synced for 90 days.
- When the browser asks for permission, choose **Always allow**. A temporary permission stops notifications when it ends.
- On iPhone and iPad, notifications work only after adding the notification page to the Home Screen (**Share → Add to Home Screen**) and opening it from there.

Notifications can arrive up to about two minutes after a message, or later if the scanner has a backlog. Unlike the chat itself, this add-on depends on Cloudflare and the browser's Web Push service.

## On-device translation

Incoming messages have a **Translate** button. Translation runs on the user's device with Bergamot, the engine used by Firefox Translations, compiled to WebAssembly. The decrypted text is not sent to a translation service. Downloading the files still reveals to those file hosts that the browser requested them.

- Supported languages: English, Russian, Ukrainian, Spanish, German, French, Japanese and Chinese. The app detects the message language. Translations between two non-English languages go through English.
- Choose the target language in **Wallet → Wallet & Settings → Translation language**. **Auto (browser)** follows the page or browser language and falls back to English. The choice is saved only on that device.
- The translator is downloaded on first use. The runtime and WebAssembly engine come from `https://orbitchat.cloud/translate/` (testnet: `/testnet/translate/`). Model files are downloaded first from IPFS through a Pinata gateway; if that fails or the file is invalid, the app tries the copy under `https://orbitchat.cloud/translate/models/`. Testnet uses its own copy under `/testnet/translate-demo/models/`.
- Before using a file, the app checks its SHA-256 hash against hashes pinned in the on-ledger app. Files that fail verification are not used. Verified files are cached in the browser.
- Translation is automatic and may contain errors. **Show original** switches back to the original message.

## Build and publish

Requirements: Node.js with ES module and import support (Node 20 or later) and npm. The browser needs DecompressionStream and Web Crypto. Run commands from the repository root.

```sh
npm ci
npm run build                  # testnet -> pwa/index.html
node pwa/build.mjs --mainnet   # mainnet, using pwa/mainnet-config.json -> pwa/mainnet/index.html
npm run build:hook             # hook -> hook/orbit_msg.wasm
```

The build bundles `pwa/src/app.js` and its libraries into a single HTML file. The current build and publishing scripts use absolute paths from the maintainer's environment; adjust those paths before running them in another checkout.

Publishing requires the wallets of the app, manifest and chunk accounts. Keep them in local files with restrictive permissions, ignored by Git, and never commit them.

```sh
# Testnet
node pwa/republish-stateless.mjs            # prepares the loader; submits no transactions
node pwa/republish-stateless.mjs --execute  # writes changed chunks, then the manifest, then the bootstrap loader

# Mainnet (real XAH)
node pwa/publish-mainnet.mjs                # dry run; submits no transactions
node pwa/publish-mainnet.mjs --execute      # funds missing accounts if needed, then publishes
```

The mainnet publisher writes changed chunks, then the manifest, then the app loader. If missing, it also sets up the hook and the official public group. Add and fund extra chunk accounts when a build no longer fits in the existing ones. Run node pwa/expand-mainnet.mjs 12 to preview creating and funding 12 accounts, then add --execute to carry it out. The script saves new keys before funding and limits each expansion to 15 XAH, leaving at least 20 XAH on rorbit.

`pwa/build-translation.mjs` and `pwa/build-translation-mainnet.mjs` build the translation runtime and the pinned hashes from the website's translation files. The website itself is deployed separately from [orbit-chat-site](https://github.com/MAG-SH-1/orbit-chat-site).

To update the testnet hook, run `node hook/upgrade-stateless.mjs` to simulate or add `--execute` to install it; see [hook/README.md](hook/README.md). The older `pwa/publish.mjs`, `pwa/republish.mjs` and `hook/deploy-and-test.mjs` scripts are for earlier or initial deployments and should not be used for routine updates.

## Tests

```sh
npm test
```

The crypto test compares wallet derivation and transaction signing against xrpl.js, checks the hybrid handshake and Double Ratchet, and verifies that a third party cannot decrypt a message. It reads ledger definitions from testnet but does not submit transactions. It requires Alice, Bob, Carol and app entries in the wallet file.

Browser tests use Python Playwright and Google Chrome at `/usr/bin/google-chrome`:

```sh
pip install playwright
python3 live-delete-direct.py
```

**Live test scripts submit real testnet transactions and spend test XAH.** `e2e.py` tests the local built app; the `live-*.py` scripts test the published app. Several older scripts target previous protocol versions. `live-delete-direct-resume.py` continues an interrupted `live-delete-direct.py` run and needs local result files that are not included here. `reject-live.mjs` sends a live test transaction to check hook rejection.

`test-xaman-chatwallet.mjs` tests chat-wallet binding, restoration, replacement, revocation, tips and withdrawal on testnet. It submits real testnet transactions.

## Limitations

- Mainnet and testnet are separate. Accounts, messages and groups do not carry over between them.
- The ledger is permanent. Neither messages nor metadata can be deleted from it.
- Forgetting the chat password, or losing a testnet wallet key and all devices that hold it, loses access to the encrypted history permanently. There is no password recovery service. Mainnet users can create a new chat wallet instead.
- Older incoming messages sent through the app account before direct delivery are not automatically discovered on a new device. They remain available only on a device that saved them or through an imported backup.
- Direct messages are filtered only by the client. Anyone can send malformed or spam transactions to a wallet; the app ignores them, but they remain in the wallet's ledger history.
- Nickname search is limited to recent app-account transactions. Use a full wallet address to find other users.
- Public RPC nodes may rate-limit requests, and login reads the user's account history.
- Messages are short text. There are no file attachments.
- The website loader, notification service, translation files and some avatar images are served from outside the ledger. Hash checks protect the app and translation files against unrecognized changes, but the website itself is not stored on the ledger.
- The default Saved history mode does not provide forward secrecy.
- The embedded xahauwin view may not persist local data; Xaman sign-in, notifications and translation require orbitchat.cloud.
- This is an actively developed project. It has not been independently security-audited.
- The publisher can still update the on-ledger app. The planned community vote and black-holing of the app, manifest and chunk accounts would make the published app immutable.

## License

[ISC License](LICENSE), copyright (c) 2026 MAG-SH-1.

Third-party components are listed in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
