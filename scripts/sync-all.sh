#!/bin/bash
set -e

echo "Generating Prisma Client..."
pnpm --filter @wesale/database exec prisma generate

echo "Building shared package..."
pnpm --filter @wesale/shared build

echo "Sync complete."
