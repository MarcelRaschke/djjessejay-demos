# iVDJ v7+ · Blue Dimension Studio

Öffne `/ivdj-v7/` über HTTPS oder starte im Repository `python -m http.server 8000` und öffne [das lokale Studio](http://localhost:8000/ivdj-v7/).

Der Mixer spielt zwei lokale Dateien über einen Equal-Power-Crossfader ab. Die BPM-Eingaben bestimmen den Wiedergabefaktor von Deck B. Mit ±20 ms kannst du die Beatphase nach Gehör verschieben. Das Frequenzspektrum zeigt den gemischten Ausgang.

Die Stem-Trennung lädt [HT-Demucs](https://huggingface.co/StemSplitio/htdemucs-onnx/tree/d54ed9eb60e258ea82131c6ee14578628816456a) (MIT, 166 MB) und [ONNX Runtime Web 1.26.0](https://www.npmjs.com/package/onnxruntime-web/v/1.26.0) (MIT). Ein Web Worker prüft den Modell-Hash und führt die Inferenz auf WASM aus. Die eingelesenen Dateien bleiben auf dem Gerät. Die Ausgabe umfasst vier gleich lange Stereo-WAVs mit 44,1 kHz und 24 Bit. Die Eingabegrenzen liegen bei 30 Sekunden, 32 MiB und höchstens zwei Kanälen. Falls ein Stem sonst clippen würde, bekommen alle vier Ausgaben dieselbe Pegelabsenkung.

Im Modulregister stehen die Prüfungen und Grenzen der 13 Module. Android-Hardware, audiovisuelle Latenz und Trennqualität mit Musikmaterial sind noch zu prüfen.

## Prüfungen

```sh
node --test .github/ivdj-v7/stem-core.test.mjs
python -m pip install playwright
python -m playwright install chromium
python .github/ivdj-v7/browser.py --model
```

Der Browser-Test lädt mit `--model` die echte Laufzeit und das Modell, verarbeitet ein synthetisches 8,1-Sekunden-Signal in zwei Abschnitten und prüft alle vier Downloads. Ohne dieses Flag führt er die Modul-, UI- und Fehlerpfadprüfungen aus. `IVDJ_CHROMIUM` akzeptiert alternativ den Pfad zu einer installierten Chromium-Binärdatei.
