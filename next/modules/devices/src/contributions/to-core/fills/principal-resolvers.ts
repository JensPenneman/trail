import { type AnsweredPrincipal, defineFill, type ServicePrincipal, within } from '@keelwerk/core';
import { sha256 } from '@keelwerk/core/crypto';
import { devicesBase } from '../../../base.ts';
import { deviceTokenResolverId } from '../../../lib/device-token-resolver-id.ts';
import { isDeviceToken } from '../../../lib/is-device-token.ts';
import { toCore } from '../contribution.ts';

const description =
  'A device token of a tracking app: a bearer token that says which device the request is from, and nothing more.';

/** The principal of a device token no device has: all of them are one, and none of them holds a claim. */
const unknownToken = 'devices.unknownToken';

/**
 * The resolver of device tokens: a bearer token shaped like one (`trl_` and 43 characters) to a
 * service principal that stands for the device its SHA-256 belongs to (the claim `device` names it),
 * or for no device when none has it. The credential grants only what the rules of `tracks.upload`
 * and `devices.deviceOfToken` give a service principal of this resolver. A token that no device has
 * is no refusal here, so that the phone's route answers it in the phone app's own words and counts
 * it; it costs a lookup in this unit and no invocation. A bearer token of another shape is for
 * another resolver.
 */
const deviceTokenFill = defineFill(within(devicesBase, toCore), 'principalResolvers', (own) => [
  {
    id: deviceTokenResolverId,
    describe: () => ({ scheme: 'bearer', description }),
    *resolve(carrier, { scope }) {
      const token = carrier.token;
      if (token === undefined || !isDeviceToken(token)) return null;
      const device = yield* own.load.devices.device.one({
        where: { tokenHash: sha256(token) },
      });
      const principal: AnsweredPrincipal<ServicePrincipal> = {
        kind: 'service',
        id: device?.id ?? unknownToken,
        idRef: device === undefined ? null : 'devices.device',
        scope: {
          backend: scope.level === 'deployment' ? null : scope.backendId,
          tenant: scope.level === 'tenant' ? scope.tenantId : null,
        },
        claims: device === undefined ? {} : { device: device.id },
        roles: [],
        memberships: [],
        via: deviceTokenResolverId,
        ref: null,
      };
      return { principal };
    },
  },
]);

type Factory = (...args: unknown[]) => unknown;

/** The same fill with `describe` beside its factory, so a surface derived without a runtime needs no bound context. */
export const principalResolversFill: typeof deviceTokenFill = {
  ...deviceTokenFill,
  factory: Object.assign((...args: unknown[]) => (deviceTokenFill.factory as Factory)(...args), {
    describe: () => [{ id: deviceTokenResolverId, scheme: 'bearer', description }],
  }),
};
