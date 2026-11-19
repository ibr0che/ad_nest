import type { RequestHandler } from 'express';
import type { HealthResponse } from '@adnest/shared';

export const getHealth: RequestHandler = (_req, res) => {
  const body: HealthResponse = {
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  };
  res.json(body);
};
