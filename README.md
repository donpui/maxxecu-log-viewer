# MaxxECU Log Viewer

**Live:** https://donpui.github.io/maxxecu-log-viewer/

A browser-based viewer for MaxxECU data logs (`.MaxxECU-Zip-log` / `.maxxlog`). All parsing happens locally in the browser; nothing is uploaded.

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
- ECU hardware, firmware and serial read from the embedded tune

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
