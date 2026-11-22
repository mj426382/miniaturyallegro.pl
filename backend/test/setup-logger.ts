import { Logger } from '@nestjs/common';

// Keep test output readable – application logs are noise here.
Logger.overrideLogger(['error']);

// Spec 28: production is closed to everyone but the owner; unit tests sign in arbitrary accounts.
process.env.ACCESS_ALLOWLIST = '*';
