/**
 * Time intervals used across the app (milliseconds).
 * - CONTAINER_LIST: how often to refresh the list of containers
 * - CONTAINER_STATS: how often to fetch stats for running containers
 */
export const REFRESH_INTERVALS = {
  CONTAINER_LIST: 3000,
  CONTAINER_STATS: 1500,
};

/**
 * Health engine thresholds (milliseconds, except where noted).
 * - CRASH_LOOP_MAX_UPTIME: died before this → crash-loop
 * - STARTING_GRACE: just started → starting
 * - RESTART_WINDOW: window in which restarts count as a loop
 * - RESTART_COUNT_ALERT: restarts within the window → restarting
 * - FAST_EXIT_MS: alive for less than this with exit code 0 → the image
 *   finished its job and is not a service, which is a diagnosis rather
 *   than a failure (TASK-8)
 */
export const HEALTH_THRESHOLDS = {
  CRASH_LOOP_MAX_UPTIME: 10_000,
  STARTING_GRACE: 5_000,
  RESTART_WINDOW: 60_000,
  RESTART_COUNT_ALERT: 3,
  FAST_EXIT_MS: 2000,
};

/**
 * Reads a positive integer from the environment, or the fallback when the
 * value is missing or is anything else (zero, negative, decimal, text).
 *
 * @param {string|undefined} raw
 * @param {number} fallback
 * @returns {number}
 */
function positiveIntOr(raw, fallback) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) return fallback;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/**
 * Log retention policy (TASK-11). The two ceilings can be overridden from the
 * environment, the same way CDD_LOG_LEVEL is:
 * - BUFFER_BYTES (CDD_LOG_BUFFER_BYTES): memory ceiling of the log buffer
 * - MAX_LINES (CDD_LOG_MAX_LINES): second safety net, in lines
 * - INITIAL_TAIL_RUNNING: lines asked for when opening a running container
 * - INITIAL_TAIL_STOPPED: 'all' = the whole log of a stopped container
 * - DIAGNOSTIC_TAIL: lines the diagnosis reads without opening the viewer
 * - LOAD_MORE_CHUNK: lines added by each "load earlier lines"
 * - MAX_LINE_BYTES: one line over this is cut, with a visible mark
 *
 * @param {Record<string, string|undefined>} [env]
 */
export function readLogRetention(env = process.env) {
  return {
    BUFFER_BYTES: positiveIntOr(env.CDD_LOG_BUFFER_BYTES, 16 * 1024 * 1024),
    MAX_LINES: positiveIntOr(env.CDD_LOG_MAX_LINES, 100_000),
    INITIAL_TAIL_RUNNING: 2_000,
    INITIAL_TAIL_STOPPED: 'all',
    DIAGNOSTIC_TAIL: 200,
    LOAD_MORE_CHUNK: 2_000,
    MAX_LINE_BYTES: 1024 * 1024,
  };
}

export const LOG_RETENTION = readLogRetention();

/** Number of steps in the container creation wizard. 5 since TASK-4 (review step). */
export const WIZARD_STEP_COUNT = 5;

/**
 * Timeout values for UI messages before they disappear.
 */
export const MESSAGE_TIMEOUTS = {
  SHORT: 2000,
  DEFAULT: 3000,
};

/**
 * Delay used before exiting the process when showing an exit message.
 */
export const EXIT_DELAY = 500;

/**
 * Operational timeouts for Docker operations and image pulls.
 */
export const TIMEOUTS = {
  CONTAINER_OP: 30000,
  PULL_IMAGE: 300000,
  COMPOSE_CHECK: 5000,
  COMPOSE_CONFIG_SERVICES: 10000,
  COMPOSE_KILL_GRACE: 3000,
};

/**
 * How often to retry connecting when Docker is unreachable (milliseconds).
 */
export const CONNECTION_RETRY_INTERVAL = 5000;

/**
 * List of well-known database image names (without tags or registry prefixes).
 */
export const DB_IMAGES = [
  'mysql',
  'mariadb',
  'postgres',
  'mongo',
  'mssql',
  'redis',
];

/**
 * Per-image profiles with required env vars, default exposed port, and suggested env vars.
 * Keys are normalized image names (no tag, no registry prefix).
 *
 * Null prototype on purpose. The lookup key comes from an image name typed by
 * the user (`imageProfiles[baseName]`), and a plain object literal would answer
 * an inherited `Object.prototype` key (`'constructor'`) with a function instead
 * of "no profile". With no prototype every lookup is own-key only.
 *
 * @type {Record<string, { requiredEnv: string[], defaultPort: string, suggestedEnv: string[] }>}
 */
export const IMAGE_PROFILES = Object.assign(Object.create(null), {
  nginx: {
    requiredEnv: [],
    defaultPort: '80',
    suggestedEnv: [],
    defaultTag: '1.27-alpine',
  },
  httpd: {
    requiredEnv: [],
    defaultPort: '80',
    suggestedEnv: [],
    defaultTag: '2.4-alpine',
  },
  caddy: {
    requiredEnv: [],
    defaultPort: '80',
    suggestedEnv: [],
    defaultTag: '2-alpine',
  },
  node: {
    requiredEnv: [],
    defaultPort: '3000',
    suggestedEnv: ['NODE_ENV=production'],
    defaultTag: '22-alpine',
  },
  python: {
    requiredEnv: [],
    defaultPort: '8000',
    suggestedEnv: ['PYTHONUNBUFFERED=1'],
    defaultTag: '3.13-slim',
  },
  openjdk: {
    requiredEnv: [],
    defaultPort: '8080',
    suggestedEnv: ['JAVA_OPTS=-Xms256m -Xmx512m'],
    defaultTag: '21-slim',
  },
  golang: {
    requiredEnv: [],
    defaultPort: '8080',
    suggestedEnv: ['GOMAXPROCS=2'],
    defaultTag: '1.24-alpine',
  },
  redis: {
    requiredEnv: [],
    defaultPort: '6379',
    suggestedEnv: ['REDIS_PASSWORD='],
    defaultTag: '7-alpine',
  },
  memcached: {
    requiredEnv: [],
    defaultPort: '11211',
    suggestedEnv: [],
    defaultTag: '1.6-alpine',
  },
  postgres: {
    requiredEnv: ['POSTGRES_PASSWORD'],
    defaultPort: '5432',
    suggestedEnv: [
      'POSTGRES_PASSWORD=',
      'POSTGRES_USER=postgres',
      'POSTGRES_DB=app',
    ],
    defaultTag: '17-alpine',
  },
  mysql: {
    requiredEnv: ['MYSQL_ROOT_PASSWORD'],
    defaultPort: '3306',
    suggestedEnv: [
      'MYSQL_ROOT_PASSWORD=',
      'MYSQL_DATABASE=app',
      'MYSQL_USER=app',
      'MYSQL_PASSWORD=',
    ],
    defaultTag: '8.4',
  },
  mariadb: {
    requiredEnv: ['MARIADB_ROOT_PASSWORD'],
    defaultPort: '3306',
    suggestedEnv: [
      'MARIADB_ROOT_PASSWORD=',
      'MARIADB_DATABASE=app',
      'MARIADB_USER=app',
      'MARIADB_PASSWORD=',
    ],
    defaultTag: '11-alpine',
  },
  mongo: {
    requiredEnv: [],
    defaultPort: '27017',
    suggestedEnv: [
      'MONGO_INITDB_ROOT_USERNAME=admin',
      'MONGO_INITDB_ROOT_PASSWORD=',
    ],
    defaultTag: '7.0',
  },
  mssql: {
    requiredEnv: ['ACCEPT_EULA', 'SA_PASSWORD'],
    defaultPort: '1433',
    suggestedEnv: ['ACCEPT_EULA=Y', 'SA_PASSWORD=', 'MSSQL_PID=Developer'],
    defaultTag: '2022-latest',
  },
  rabbitmq: {
    requiredEnv: [],
    defaultPort: '5672',
    suggestedEnv: ['RABBITMQ_DEFAULT_USER=guest', 'RABBITMQ_DEFAULT_PASS='],
    defaultTag: '4-management-alpine',
  },
  kafka: {
    requiredEnv: [],
    defaultPort: '9092',
    suggestedEnv: [
      'KAFKA_NODE_ID=1',
      'KAFKA_PROCESS_ROLES=broker,controller',
      'KAFKA_LISTENERS=PLAINTEXT://0.0.0.0:9092,CONTROLLER://0.0.0.0:9093',
      'KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://localhost:9092',
      'KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT',
      'KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER',
      'KAFKA_CONTROLLER_QUORUM_VOTERS=1@localhost:9093',
      'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1',
    ],
    defaultTag: 'latest',
  },
  zookeeper: {
    requiredEnv: [],
    defaultPort: '2181',
    suggestedEnv: ['ALLOW_ANONYMOUS_LOGIN=yes'],
    defaultTag: '3.9',
  },
  elasticsearch: {
    requiredEnv: [],
    defaultPort: '9200',
    suggestedEnv: [
      'discovery.type=single-node',
      'xpack.security.enabled=false',
    ],
    defaultTag: '8.14',
  },
  minio: {
    requiredEnv: ['MINIO_ROOT_USER', 'MINIO_ROOT_PASSWORD'],
    defaultPort: '9000',
    suggestedEnv: [
      'MINIO_ROOT_USER=admin',
      'MINIO_ROOT_PASSWORD=',
      'MINIO_CONSOLE_ADDRESS=:9001',
    ],
    defaultTag: 'latest',
  },
  wordpress: {
    requiredEnv: [
      'WORDPRESS_DB_HOST',
      'WORDPRESS_DB_USER',
      'WORDPRESS_DB_PASSWORD',
      'WORDPRESS_DB_NAME',
    ],
    defaultPort: '8080',
    suggestedEnv: [
      'WORDPRESS_DB_HOST=db',
      'WORDPRESS_DB_USER=wp',
      'WORDPRESS_DB_PASSWORD=',
      'WORDPRESS_DB_NAME=wordpress',
      'WORDPRESS_TABLE_PREFIX=wp_',
    ],
    defaultTag: '7.1-apache',
  },
});

/**
 * Given an image name (with or without tag), returns the image name with a
 * default tag appended when the image matches a known profile and has no
 * explicit tag. Returns the input unchanged otherwise.
 *
 * @param {string} imageName - e.g. 'postgres', 'postgres:15', 'unknownimage'
 * @param {Record<string, { defaultTag: string }>} profiles
 * @returns {string}
 */
export function resolveImageTag(imageName, profiles = IMAGE_PROFILES) {
  if (!imageName) return imageName;
  if (imageName.includes(':')) return imageName;
  const baseName = imageName.trim().toLowerCase().split('/').pop();
  const profile = profiles[baseName];
  if (!profile?.defaultTag) return imageName;
  return `${imageName}:${profile.defaultTag}`;
}
