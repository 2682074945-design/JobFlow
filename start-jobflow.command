#!/bin/bash
# Double-click launcher for macOS: starts JobFlow on http://127.0.0.1:4173
cd "$(dirname "$0")" || exit 1
exec npm start
