declare module 'des.js' {
  export class DES {
    constructor(options: { key: number[]; type: 'encrypt' | 'decrypt'; padding?: boolean });
    update(input: number[]): number[];
    final(input?: number[]): number[];
  }

  export const CBC: {
    instantiate(base: typeof DES): {
      new(options: { key: number[]; iv: number[]; type: 'encrypt' | 'decrypt'; padding?: boolean }): DES;
    };
  };
}
