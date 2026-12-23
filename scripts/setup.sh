#!/bin/bash
set -e
export PATH=/opt/homebrew/bin:$PATH

echo "== Installing CLI dependencies =="
brew install ollama whisper-cpp jq

echo "== Pulling the default model (qwen3:8b, ~5GB) =="
ollama pull qwen3:8b

echo "== Building the mic recorder helper =="
bash ~/jarvis/scripts/build-mic.sh

echo "== Downloading the whisper model (~574MB, multilingual) =="
mkdir -p ~/.jarvis/models
curl -sL -o ~/.jarvis/models/whisper-turbo-q5.bin "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin"

echo "== Setup complete =="
echo "Start the Ollama server with: ollama serve"
echo "Then try: node ~/jarvis/jarvis.mjs chat"
