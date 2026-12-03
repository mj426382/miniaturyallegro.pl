import { Module } from '@nestjs/common';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { JWT_ALGORITHM } from './jwt-algorithm';
import { ReferralsModule } from '../referrals/referrals.module';
import { AccountTombstoneModule } from '../users/account-tombstone.module';

@Module({
  imports: [
    ReferralsModule,
    AccountTombstoneModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          algorithm: JWT_ALGORITHM,
          expiresIn: (configService.get<string>('JWT_EXPIRES_IN') || '7d') as JwtSignOptions['expiresIn'],
        },
        verifyOptions: { algorithms: [JWT_ALGORITHM] },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
