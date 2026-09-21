const dotenv = require('dotenv');
const path = require('path');

// 加载根 .env，使 NEXT_PUBLIC_* 变量在构建时可用
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Docker 生产镜像使用 standalone 产物（见 Dockerfile.landing）
  output: 'standalone',
};

module.exports = nextConfig;
