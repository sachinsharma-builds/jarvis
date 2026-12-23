#!/bin/bash
set -e
export PATH=/opt/homebrew/bin:/usr/bin:/bin
swiftc -o ~/jarvis/bin/jarvis-mic ~/jarvis/lib/swift/MicRecorder.swift
echo "Built ~/jarvis/bin/jarvis-mic"
