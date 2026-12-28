# MaxxECU Log Viewer

**Live:** https://maxx.boringapp.lt/

A browser-based viewer for MaxxECU data logs (`.MaxxECU-Zip-log` / `.maxxlog`). All parsing happens locally in the browser; logs stay on your device unless you share them.

```sh
npm install
npm run dev          # http://localhost:5173
npm run build        # static site in dist/
npm run test:parse   # parse every sample log in log_*/ and print a summary (logs are git-ignored)
```

## Features
- Drag & drop or open several logs at once; switch between them in the sidebar
- Stacked, time-synced channel panes with a shared cursor and live values
- Zoom by dragging, mouse wheel, or the overview strip; shift+drag to pan; double-click to reset
- Min / avg / max for each selected channel over the visible range
- Scatter view (for example RPM × MAP coloured by lambda error), for the full log or the visible range
- Export the visible range to CSV
- Share a log with a one-time link
- ECU hardware, firmware and serial read from the embedded tune

## Sharing
**Share** creates a link such as `https://maxx.boringapp.lt/share/#7-four-random-code-words`. Keep the tab open; when the other person opens the link, the log is sent to them, opens in their viewer and is saved to their downloads. The first person to open a link uses it up.

The transfer is end-to-end encrypted with Magic Wormhole, using [wormhole-send](https://github.com/donpui/wormhole-send) and [web-spake2-js](https://github.com/donpui/web-spake2-js). It passes through Least Authority's public servers, which see only encrypted data. Anyone who gets the link first can receive the log, so send it privately.

The ECU tune and serial embedded in a `.MaxxECU-Zip-log` are left out unless you choose to include them.

To develop against local servers, run `docker compose up` in wormhole-send, then:
```sh
VITE_WORMHOLE_MAILBOX=ws://localhost:4000/v1 VITE_WORMHOLE_RELAY=ws://localhost:4002 npm run dev
```

## File format (reverse-engineered)
`.MaxxECU-Zip-log` is a ZIP containing:
- `*.maxxlog`: LZ4 frame wrapping the binary log
- `*.LogMetaData`: `LogRate=0.02` (seconds per row) and similar lines
- `*.MaxxECU-save`: the embedded tune as UTF-16 XML

Decompressed `.maxxlog` (little-endian):
```
u32 channelCount
u32 rowCount
channelCount × { u8 nameLen; char name[nameLen] /* "RPM [61]" */; f32 scale }
channelCount × rowCount × i16       // column-major; value = raw × scale
```
`Log Timestamp` is the time since the previous row, in ms. The viewer builds the time axis from it, or from `LogRate` if that channel is missing.
