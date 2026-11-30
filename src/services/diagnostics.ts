import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import process from 'node:process';
import type { AppConfig } from '../config.js';

export interface DiagnosticsRequest {
  ip: string;
  protocol: string;
  host: string;
  ips: string[];
}

export interface ContainerInfo {
  containerized: boolean;
  runtime: 'docker' | 'kubernetes' | 'unknown' | null;
}

export interface Diagnostics {
  runtime: {
    nodeVersion: string;
    platform: string;
    arch: string;
    release: string;
    pid: number;
    uptimeSeconds: number;
    startedAt: string;
    instanceId: string;
    hostname: string;
  };
  memory: {
    rssBytes: number;
    heapTotalBytes: number;
    heapUsedBytes: number;
    externalBytes: number;
    arrayBuffersBytes: number;
  };
  cpu: {
    count: number;
    model: string;
    speedMHz: number;
    processUserMicros: number;
    processSystemMicros: number;
  };
  container: ContainerInfo;
  proxy: {
    trustProxy: boolean;
    ip: string;
    protocol: string;
    host: string;
    forwardedIps: string[];
  };
  build: AppConfig['build'];
  environment: string;
}

function detectContainer(): ContainerInfo {
  if (existsSync('/.dockerenv')) {
    return { containerized: true, runtime: 'docker' };
  }

  if (process.env.KUBERNETES_SERVICE_HOST !== undefined) {
    return { containerized: true, runtime: 'kubernetes' };
  }

  try {
    const cgroup = readFileSync('/proc/self/cgroup', 'utf8');
    if (cgroup.includes('kubepods')) {
      return { containerized: true, runtime: 'kubernetes' };
    }
    if (cgroup.includes('docker') || cgroup.includes('containerd')) {
      return { containerized: true, runtime: 'docker' };
    }
  } catch {
    // /proc/self/cgroup is not available on every platform.
  }

  return { containerized: false, runtime: null };
}

export function collectDiagnostics(
  config: AppConfig,
  request: DiagnosticsRequest,
  startedAt: number,
): Diagnostics {
  const cpus = os.cpus();
  const firstCpu = cpus[0];
  const memory = process.memoryUsage();
  const cpuUsage = process.cpuUsage();
  const container = detectContainer();

  return {
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      pid: process.pid,
      uptimeSeconds: Math.floor(process.uptime()),
      startedAt: new Date(startedAt).toISOString(),
      instanceId: config.instanceId,
      hostname: os.hostname(),
    },
    memory: {
      rssBytes: memory.rss,
      heapTotalBytes: memory.heapTotal,
      heapUsedBytes: memory.heapUsed,
      externalBytes: memory.external,
      arrayBuffersBytes: memory.arrayBuffers,
    },
    cpu: {
      count: cpus.length,
      model: firstCpu?.model ?? 'unknown',
      speedMHz: firstCpu?.speed ?? 0,
      processUserMicros: cpuUsage.user,
      processSystemMicros: cpuUsage.system,
    },
    container,
    proxy: {
      trustProxy: config.trustProxy !== false,
      ip: request.ip,
      protocol: request.protocol,
      host: request.host,
      forwardedIps: request.ips,
    },
    build: config.build,
    environment: config.appEnv,
  };
}
