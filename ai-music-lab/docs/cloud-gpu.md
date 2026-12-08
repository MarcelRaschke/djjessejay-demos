<!-- SPDX-License-Identifier: MIT -->
# Cloud-GPU-Setup für den Phase-0-Benchmark

Stand: Dez. 2026. Ziel: `benchmark/run.py` mit allen Modellen (musicgen-small/medium, acestep, yue2) auf gemieteter GPU laufen lassen — ohne eigene GPU.

## Provider-Vergleich (Preise ca., Dez. 2026 — live prüfen, schwankt)

| Anbieter | RTX 4090 (24 GB) | H100 (80 GB) | Abrechnung | Besonderheit |
|---|---|---|---|---|
| **RunPod** (empfohlen: Zuverlässigkeit) | $0.34/h Community, $0.89/h Secure | $1.99–2.89 PCIe, $2.69–4.39 SXM | pro Sekunde, Prepaid-Credits (ab $10; $25 Gratis-Credits für Neukonten) | Pods + Templates („Runpod PyTorch 2.8.0"), SSH + Jupyter (Port 8888); gestoppter Pod: Volume $0.20/GB/Monat |
| **Vast.ai** (günstigste Option) | ab ~$0.07–0.59/h (Marktplatz, schwankt) | ~$1.47–1.87/h | pro Sekunde | P2P-Marktplatz; Hosts nach `reliability > 0.99` filtern; CLI `vastai`, Docker-Templates (pytorch) |
| **Spheron** | ~$0.52/h (Spot bis −50 %) | ~$3.96/h on-demand | pro Minute, Deposit ab $15 (Karte) / $50 (Krypto) | SSH-Key Pflicht, Ubuntu 22.04, Deploy in <2 min, `ssh ubuntu@<ip>`, Storage/Bandbreite inklusive, API verfügbar |

**Empfehlung für den Benchmark:** RTX 4090 (24 GB VRAM) reicht für musicgen-small/medium + acestep (H1: <4 GB). `yue2` braucht laut Roadmap ~24 GB — das passt knapp in eine 4090; bei OOM auf H100 80 GB wechseln. Kosten geschätzt: 4 Modelle × 10 Prompts × 2 Seeds = 80 Generierungen à 8 s → auf 4090 ca. 15–40 min GPU-Zeit → **insgesamt deutlich unter $2**.

## Schritt-für-Schritt (RunPod-Beispiel)

1. **Account + Credits**: runpod.io → mit Google anmelden → Billing → $10–25 laden.
2. **SSH-Key** (lokal, z. B. auf dem Handy via Termux oder PC):
   ```bash
   ssh-keygen -t ed25519 -C "dein@email"   # dann: cat ~/.ssh/id_ed25519.pub
   ```
   Public Key in RunPod unter Settings → SSH Keys eintragen.
3. **Pod starten**: Pods → New Pod → GPU: RTX 4090 → Template: „Runpod PyTorch 2.8.0" (enthält Python + CUDA-torch) → Disk: 100 GB → Deploy.
4. **Verbinden**: Pod-Details → SSH-Befehl kopieren (`ssh root@<ip> -p <port>`) bzw. JupyterLab-Port 8888 öffnen. Prüfen:
   ```bash
   nvidia-smi
   python -c "import torch; print(torch.__version__, torch.cuda.is_available())"
   ```
5. **Setup + Benchmark auf der Instanz**:
   ```bash
   git clone https://github.com/MarcelRaschke/djjessejay-demos.git
   cd djjessejay-demos/ai-music-lab
   bash benchmark/cloud-setup.sh          # venv + Deps (CUDA-torch)
   python benchmark/run.py --models musicgen-small,musicgen-medium,acestep,yue2 --seconds 8 --seeds 42,43
   ```
   (Details/Varianten: Spheron/Vast.ai unten.)
6. **Ergebnisse holen**:
   ```bash
   # lokal (vom PC/Handy):
   scp -P <port> root@<ip>:/root/djjessejay-demos/ai-music-lab/benchmark/results.csv .
   # oder: git add/commit/push von der Instanz (dann PR mit results.csv + report.md)
   ```
7. **WICHTIG – Kosten stoppen**: Pod **Terminate** (nicht nur Stop — Volume kostet $0.20/GB/Monat). Danach Blindtest (n≥10) → MOS/ELO → `benchmark/report.md` mit H1–H4 belegt/widerlegt.

## Spheron (Alternative)

app.spheron.ai → Deposit ($15 Karte) → SSH-Key hochladen → „Deploy Instance" → GPU RTX 4090, OS Ubuntu 22.04, Region nahe dir → ~30 s warten → SSH-Befehl kopieren → `ssh ubuntu@<ip>` → `nvidia-smi` → dann Schritte 5–7 wie oben (Repo klonen, `bash benchmark/cloud-setup.sh`, Benchmark, Ergebnisse via scp, Instanz terminieren).

## Vast.ai (Budget-Option)

vast.ai → Create → Suche: `gpu_name==RTX_4090 reliability > 0.99` → Host mit gutem DLPerf/$ wählen → Template „PyTorch" → Rent (on-demand, nicht interruptible) → SSH-Verbindung angezeigt → Schritte 5–7 wie oben. CLI-Alternative: `pip install vastai; vastai search instances 'gpu_name==RTX_4090 reliability > 0.99'; vastai create instance <ID> --image pytorch/pytorch:latest`.

## Was `benchmark/cloud-setup.sh` macht

Idempotent auf einer frischen Ubuntu/PyTorch-Instanz:

```bash
sudo apt-get update && sudo apt-get install -y git python3-venv python3-pip
# Repo liegt entweder schon (bei Template mit Volume) oder wird geklont:
[ -d djjessejay-demos ] || git clone https://github.com/MarcelRaschke/djjessejay-demos.git
cd djjessejay-demos/ai-music-lab
bash setup.sh            # venv + torch(CUDA) + audiocraft-Deps + spacy-Modell
python -c "import torch; assert torch.cuda.is_available(), 'keine GPU!'"
echo "bereit: python benchmark/run.py --models musicgen-small,musicgen-medium,acestep,yue2 --seconds 8 --seeds 42,43"
```
