import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg", "firebase-admin"],
};

export default nextConfig;
