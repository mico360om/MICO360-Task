export type DevicePlatform = 'ANDROID' | 'IOS' | 'WEB';

export interface DeviceTokenRecord {
  id: string;
  userId: string;
  token: string;
  platform: DevicePlatform;
  createdAt: Date;
  lastSeenAt: Date;
}

export interface RegisterDeviceTokenData {
  userId: string;
  token: string;
  platform: DevicePlatform;
  /** 1.28: the sign-in it was registered in (signing that device out removes it); null when unknown. */
  familyId?: string | null;
}

export interface DeviceTokenRepository {
  findByToken(token: string): Promise<DeviceTokenRecord | null>;
  /** Create the token, or (if it already exists) reassign it to this user and bump lastSeenAt. */
  upsert(data: RegisterDeviceTokenData): Promise<DeviceTokenRecord>;
  deleteByToken(token: string): Promise<void>;
  /** Forget every phone of a user (their access was revoked); returns how many were removed. */
  deleteForUser(userId: string): Promise<number>;
  listForUser(userId: string): Promise<DeviceTokenRecord[]>;
}
