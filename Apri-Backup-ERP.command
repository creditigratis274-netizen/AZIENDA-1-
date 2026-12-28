#!/bin/zsh

set -e

ERP_URL="${ERP_URL:-http://127.0.0.1:3000}"
ERP_URL="${ERP_URL%/}"

open "${ERP_URL}/settings?tab=backups"
