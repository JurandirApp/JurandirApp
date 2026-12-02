import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { mcpPageSecurityHeaders } from "./lib/mcp/security-headers";

const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  async headers() {
    return mcpPageSecurityHeaders();
  },
};

export default withNextIntl(nextConfig);
