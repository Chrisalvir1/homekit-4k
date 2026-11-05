/**
 * @group Controller API
 */
// eslint-disable-next-line no-restricted-syntax
export var DefaultControllerType;
(function (DefaultControllerType) {
    DefaultControllerType["CAMERA"] = "camera";
    DefaultControllerType["REMOTE"] = "remote";
    DefaultControllerType["TV"] = "tv";
    DefaultControllerType["ROUTER"] = "router";
    DefaultControllerType["LOCK"] = "lock";
    DefaultControllerType["CHARACTERISTIC_TRANSITION"] = "characteristic-transition";
})(DefaultControllerType || (DefaultControllerType = {}));
/**
 * @param controller
 * @group Controller API
 */
export function isSerializableController(controller) {
    return 'serialize' in controller && 'deserialize' in controller && 'setupStateChangeDelegate' in controller;
}
//# sourceMappingURL=Controller.js.map