export declare const ZONE_DATA_VERSION = 2;
/**
 * How the zones of a Zone Data entry form its region of interest. A plugin reads it through `api.hap`, as in `hap.CameraZoneApplicationMethod.NORMAL`.
 * @enum
 * @group Camera
 */
export declare const CameraZoneApplicationMethod: {
    /**
     * The union of the zones' interiors forms the region of interest.
     */
    readonly NORMAL: 1;
    /**
     * The intersection of the zones' exteriors forms the region of interest.
     */
    readonly INVERTED: 2;
};
export type CameraZoneApplicationMethod = (typeof CameraZoneApplicationMethod)[keyof typeof CameraZoneApplicationMethod];
/**
 * One vertex of a zone polygon, in the sensor's coordinate space, whose top-left corner is (0, 0).
 * @group Camera
 */
export type CameraZoneVertex = [x: number, y: number];
/**
 * One zone: a non-self-intersecting polygon, an edge implied between each vertex and the next and between the last vertex and the first.
 * @group Camera
 */
export interface CameraZonePolygon {
    /**
     * The UUID identifying the zone.
     */
    identifier: string;
    /**
     * The polygon's vertices.
     */
    vertices: CameraZoneVertex[];
}
/**
 * One Zone Data entry: a set of zones and how they form a region of interest.
 * @group Camera
 */
export interface CameraZoneData {
    /**
     * How the zones form the region of interest.
     */
    method: CameraZoneApplicationMethod;
    /**
     * One entry per zone.
     */
    polygons: CameraZonePolygon[];
}
/**
 * The value of Camera Zones: the user's zones over the image.
 */
export interface CameraZonesPayload {
    /**
     * The version of the Zone Data, which the decoder reads only at 2, the version the spec has implementations write.
     */
    zoneDataVersion: number;
    /**
     * One entry per Zone Data TLV8.
     */
    zoneData: CameraZoneData[];
}
/**
 * Encodes a Camera Zones value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraZones(payload: CameraZonesPayload): string;
/**
 * Decodes a Camera Zones value, refusing a Zone Data version other than 2, since the version decides how the Zone Data reads.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeCameraZones(value: string): CameraZonesPayload;
