#!/bin/sh
set -eu
base="http://127.0.0.1:${1:-3099}"
curl -fsS --max-time 5 "$base/health"
curl -fsS --max-time 5 "$base/readyz"
curl -fsS --max-time 5 "$base/" | grep -q 'AgentReview Studio'
echo ' AgentReview Studio ready'
