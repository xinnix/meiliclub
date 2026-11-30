#!/bin/bash
set -e

echo "Generating Prisma Client..."
pnpm --filter @meiliclub/database exec prisma generate

echo "Building shared package..."
pnpm --filter @meiliclub/shared build

echo "Sync complete."
