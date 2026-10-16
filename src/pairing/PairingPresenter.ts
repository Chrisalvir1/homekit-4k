export class PairingPresenter {
  present() {
    return { available: false, brand: 'HOMEKIT 4K — by Chrisalvir',
      reason: 'No published accessory or pairing credentials in Phase 1.' } as const;
  }
}
