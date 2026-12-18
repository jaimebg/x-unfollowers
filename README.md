# X Unfollowers

Find out which accounts you follow on X (Twitter) don't follow you back, and choose which ones to unfollow, from an interface that opens right inside x.com. Nothing to install and no password needed.

The website has a copy button and an interactive demo: [jaimebg.github.io/x-unfollowers](https://jaimebg.github.io/x-unfollowers/)

## How to use it

1. Copy the code from the [website](https://jaimebg.github.io/x-unfollowers/) or from [`xunfollowers.js`](xunfollowers.js).
2. Open [x.com](https://x.com) while logged in and open the console: `⌘ ⌥ J` on Mac, `Ctrl Shift J` on Windows and Linux.
3. Paste the code and press Enter. If the browser asks you to confirm pasting, type `allow pasting` and press Enter.

The website also offers a bookmarklet, so you don't have to open the console.

## What it does

- Scans the accounts you follow live and saves the result in your browser for next time.
- Sorts them into three tabs: Not following back, Whitelist and Mutuals.
- Keeps a whitelist. Use ☆ to keep accounts even if they don't follow you back, and export or import the list as JSON.
- Searches by name, username or bio, hides verified or private accounts, and sorts by follow order, followers or name.
- Unfollows only the accounts you select, one at a time, with random pauses (6–10 s by default) and a stop button.
- Waits and retries with growing pauses if X rate-limits the actions (429), and stops if X rejects them (401/403).
- Has a dry run mode to try the queue without unfollowing anyone.
- Comes in English and Spanish, picked automatically from your browser language. You can override it in Settings.

## How it works

It is a single JavaScript file with no dependencies and no build step. It runs on the x.com page, with your session, and draws its interface in a Shadow DOM on top of the page. There is no server and nothing is sent to third parties.

It uses two internal endpoints of the X web client:

- `GET /i/api/1.1/friends/list.json`: the accounts you follow, 200 per request. Each account carries a `followed_by` field, so your followers list is never downloaded.
- `POST /i/api/1.1/friendships/destroy.json`: unfollow.

These endpoints are undocumented and can change without notice.

## Development

`demo.html` loads the real interface against a fake API, without touching X:

```bash
python3 -m http.server 8765 --bind 127.0.0.1
# http://127.0.0.1:8765/demo.html
# ?lang=en|es forces a language; ?n=2000 changes the number of accounts;
# ?fail=429 and ?fail=403 simulate unfollow errors
```

Translations live in the `I18N` table at the top of `xunfollowers.js` and in the `ES` and `STR` tables of `index.html`.

The website (`index.html`) is published with GitHub Pages from the root of `main`.

## Credits

This project is based on the ideas of two projects:

- **[InstagramUnfollowers](https://github.com/davidarroyo1234/InstagramUnfollowers)** by davidarroyo1234: the experience of pasting a script into the console and getting a full interface (scan, whitelist, selection), plus the idea of a website with a copy button.
- **[XCleanse](https://github.com/yashk1998/XCleanse)** by yashk1998: the approach for X, using the internal endpoints with the browser session and pausing on rate limits.

The X Unfollowers code is written from scratch.

## Disclaimer

Automating actions is against X's rules and can get your account rate-limited or restricted. Use it in small batches, at your own risk. Independent project, not affiliated with X Corp.

## License

[MIT](LICENSE)
