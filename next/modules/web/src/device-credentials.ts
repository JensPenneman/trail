interface Ingest {
  readonly overland: string;
  readonly owntracks: string;
  readonly osmand: string;
}

const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

/** Initials of a device's name ("Jens’s Pixel 8" gives "JP"): up to two letters or digits, as OwnTracks takes them. */
const trackerIdOf = (name: string): string => {
  const words: string[] = [];
  let word = '';
  for (const char of name.normalize('NFKD').replaceAll(/\p{M}/gu, '')) {
    if (char === "'" || char === '’') continue;
    if (/^[A-Za-z0-9]$/u.test(char)) {
      word += char;
    } else {
      if (word !== '') words.push(word);
      word = '';
    }
  }
  if (word !== '') words.push(word);
  const [first = '', second] = words;
  const initials =
    second === undefined ? first.slice(0, 2) : `${first.charAt(0)}${second.charAt(0)}`;
  return initials === '' ? 'TR' : initials.toUpperCase();
};

/*
 * OwnTracks' tracking per platform, as production Trail sets them: iOS moves with GPS on, Android
 * takes significant changes with the high-accuracy locator; the iPhone's second profile saves battery.
 */
const tracking = {
  ios: { monitoring: 2, locatorDisplacement: 30, locatorInterval: 60 },
  iosSignificant: { monitoring: 1, locatorDisplacement: 30, locatorInterval: 60 },
  android: {
    monitoring: 1,
    locatorDisplacement: 25,
    locatorInterval: 15,
    moveModeLocatorInterval: 15,
    locatorPriority: 'HighAccuracy',
    pegLocatorFastestIntervalToInterval: true,
  },
} as const;

const owntracksUrl = (
  profile: keyof typeof tracking,
  connection: { url: string; username: string; token: string; deviceId: string; trackerId: string },
): string => {
  const credentials =
    profile === 'android'
      ? { auth: true, username: connection.username, password: connection.token }
      : {
          auth: false,
          username: connection.username,
          httpHeaders: `Authorization: Bearer ${connection.token}`,
        };
  const configuration = {
    ...Object.fromEntries([['_type', 'configuration']]),
    mode: 3,
    url: connection.url,
    ...credentials,
    deviceId: connection.deviceId,
    tid: connection.trackerId,
    extendedData: true,
    ...tracking[profile],
  };
  return `owntracks:///config?inline=${encodeURIComponent(base64(JSON.stringify(configuration)))}`;
};

/**
 * What the phone needs, for the device's app: the endpoint, the token where the app expects it and a
 * setup link where the app takes one. The token is the one just made; the answer that carries these is
 * the only place it is ever shown.
 */
export function deviceCredentials(input: {
  readonly app: 'overland' | 'owntracks' | 'traccar' | 'osmand' | 'gpslogger';
  readonly ingestUrls: Ingest;
  readonly accessToken: string;
  readonly deviceKey: string;
  readonly deviceName: string;
}) {
  const { accessToken, deviceKey, ingestUrls } = input;
  switch (input.app) {
    case 'overland': {
      const query = new URLSearchParams([
        ['url', ingestUrls.overland],
        ['token', accessToken],
        ['device_id', deviceKey],
      ]);
      return {
        app: 'overland' as const,
        endpoint: ingestUrls.overland,
        accessToken,
        deviceKey,
        setupUrl: `overland://setup?${query.toString()}`,
      };
    }
    case 'owntracks': {
      const connection = {
        url: ingestUrls.owntracks,
        username: deviceKey,
        token: accessToken,
        deviceId: deviceKey,
        trackerId: trackerIdOf(input.deviceName),
      };
      return {
        app: 'owntracks' as const,
        endpoint: connection.url,
        username: connection.username,
        accessToken,
        deviceId: connection.deviceId,
        trackerId: connection.trackerId,
        setupUrls: {
          ios: owntracksUrl('ios', connection),
          iosSignificant: owntracksUrl('iosSignificant', connection),
          android: owntracksUrl('android', connection),
        },
      };
    }
    case 'traccar': {
      const query = new URLSearchParams([
        ['url', ingestUrls.osmand],
        ['id', accessToken],
        ['accuracy', 'highest'],
        ['distance', '30'],
        ['interval', '30'],
        ['angle', '30'],
        ['buffer', 'true'],
        ['stop_detection', 'true'],
      ]);
      return {
        app: 'traccar' as const,
        endpoint: ingestUrls.osmand,
        accessToken,
        setupUrl: `org.traccar.client://setup?${query.toString()}`,
      };
    }
    case 'osmand':
      return {
        app: 'osmand' as const,
        endpoint: ingestUrls.osmand,
        accessToken,
        urlTemplate: `${ingestUrls.osmand}?token=${accessToken}&lat={0}&lon={1}&timestamp={2}&accuracy={3}&altitude={4}&speed={5}&bearing={6}&batt={11}`,
      };
    case 'gpslogger':
      return {
        app: 'gpslogger' as const,
        endpoint: ingestUrls.osmand,
        accessToken,
        url: `${ingestUrls.osmand}?lat=%LAT&lon=%LON&timestamp=%TIME&accuracy=%ACC&altitude=%ALT&speed=%SPD&bearing=%DIR&batt=%BATT&charge=%ISCHARGING`,
        headers: `Authorization: Bearer ${accessToken}`,
      };
  }
}
