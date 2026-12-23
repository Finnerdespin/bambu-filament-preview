# Bambu Filament Preview

Preview an STL or 3MF model in the colour and finish of a Bambu Lab filament — right in the browser, with the model parsed locally (nothing is uploaded).

Paste a Bambu Lab **PLA** product link (for example `https://eu.store.bambulab.com/en/products/pla-marble?id=43964050964699`) and the model renders in exactly that filament variant. Colours use Bambu Lab's official hex values where available.

## Run

```bash
python3 server.py        # serves the site + a small product-page lookup endpoint
# open http://127.0.0.1:8765
```

`server.py` (standard library only) also serves `/api/product`, which fetches the store page server-side — browsers block that cross-origin. Without it the site falls back to direct/proxied fetches.

Unofficial fan tool; not affiliated with Bambu Lab.
