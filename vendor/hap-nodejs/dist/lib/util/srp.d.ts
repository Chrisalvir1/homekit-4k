import { Buffer } from 'node:buffer';
/**
 * The verifier v = g^x mod N, where x = H(s | H(I | ":" | p)).
 * @param salt - The salt s.
 * @param identity - The username I.
 * @param password - The password p, which pair setup takes as the setup code.
 * @returns PAD(v).
 */
export declare function verifier(salt: Buffer, identity: Buffer, password: Buffer): Buffer;
/**
 * The server's exponent b = H(PAD(secret) | PAD(v)), derived from random bytes rather than being them. Whoever learns b and sees B = k*v + g^b can
 * work out v, and the random bytes alone do not give b.
 * @param secret - The random bytes, read as an unsigned big-endian number.
 * @param v - PAD(v).
 * @returns b.
 */
export declare function serverExponent(secret: Buffer, v: Buffer): Buffer;
/**
 * The server's public key B = (k*v + g^b) mod N.
 * @param v - PAD(v).
 * @param b - The server's exponent.
 * @returns PAD(B).
 */
export declare function serverPublicKey(v: Buffer, b: Buffer): Buffer;
/**
 * The scrambling parameter u = H(PAD(A) | PAD(B)).
 * @param A - The controller's public key, as it sent it.
 * @param B - PAD(B).
 * @returns u.
 */
export declare function scramblingParameter(A: Buffer, B: Buffer): Buffer;
/**
 * The premaster secret S = (A * v^u)^b mod N.
 * @param A - The controller's public key.
 * @param v - PAD(v).
 * @param u - The scrambling parameter.
 * @param b - The server's exponent.
 * @returns PAD(S).
 */
export declare function premasterSecret(A: Buffer, v: Buffer, u: Buffer, b: Buffer): Buffer;
/**
 * The session key K = H(PAD(S)).
 * @param S - PAD(S).
 * @returns K.
 */
export declare function sessionKey(S: Buffer): Buffer;
/**
 * The controller's proof M1 = H((H(N) xor H(g)) | H(I) | s | A | PAD(B) | K).
 * @param identity - The username I.
 * @param salt - The salt s.
 * @param A - The controller's public key, as it sent it.
 * @param B - PAD(B).
 * @param K - The session key.
 * @returns M1.
 */
export declare function clientProof(identity: Buffer, salt: Buffer, A: Buffer, B: Buffer, K: Buffer): Buffer;
/**
 * The server's proof M2 = H(A | M1 | K).
 * @param A - The controller's public key, as it sent it.
 * @param M1 - The controller's proof.
 * @param K - The session key.
 * @returns M2.
 */
export declare function serverProof(A: Buffer, M1: Buffer, K: Buffer): Buffer;
/**
 * The accessory's side of one pair setup's exchange. Built at M1, it gives B for M2. At M3 it takes the controller's public key A, checks the
 * controller's proof M1 and gives its own, M2, and it holds the session key K, from which M5 and M6 derive their keys.
 */
export declare class SRPServer {
    private readonly identity;
    private readonly salt;
    private readonly verifier;
    private readonly exponent;
    private readonly publicKey;
    private session?;
    /**
     * Computes v, b and B.
     * @param salt - The salt s, which M2 sends.
     * @param identity - The username I, `Pair-Setup` in pair setup.
     * @param password - The setup code.
     * @param secret - The random bytes b is derived from.
     */
    constructor(salt: Buffer, identity: Buffer, password: Buffer, secret: Buffer);
    /**
     * @returns PAD(B), the server's public key.
     */
    computeB(): Buffer;
    /**
     * Takes the controller's public key and computes u, S, K, M1 and M2. It throws for an A longer than the 384 bytes of N, which has no PAD, and for an
     * A outside 2 to N - 1, which is no public key of the group: an A of 0 mod N would fix S, and with it K, without the setup code, and an A of 1 is g^0, a
     * key with no secret behind it.
     * @param A - The controller's public key, as it sent it.
     */
    setA(A: Buffer): void;
    /**
     * Compares the controller's proof with M1 in constant time, and throws for a proof that differs, the mark of a wrong setup code.
     * @param M1 - The controller's proof.
     */
    checkM1(M1: Buffer): void;
    /**
     * @returns M2, the server's proof.
     */
    computeM2(): Buffer;
    /**
     * @returns K, the session key.
     */
    computeK(): Buffer;
    private established;
}
