import amqp, { type Channel, type ChannelModel, type ConsumeMessage } from 'amqplib';
import type { Logger } from 'pino';

export const EVENTS_EXCHANGE = 'zippit.events';
export const DLX_EXCHANGE = 'zippit.dlx';
export const USER_QUEUE = 'user.events.q';

export interface DomainEventEnvelope {
  eventId: string;
  eventType: string;
  eventVersion: string;
  occurredAt: string;
  correlationId: string;
  producer: string;
  payload: Record<string, unknown>;
}

export interface RabbitConsumerHandle {
  isConnected: () => boolean;
  close: () => Promise<void>;
}

export function startRabbitConsumer(
  rabbitmqUrl: string | undefined,
  onEvent: (envelope: DomainEventEnvelope) => Promise<void>,
  logger: Logger,
): RabbitConsumerHandle {
  let conn: ChannelModel | null = null;
  let ch: Channel | null = null;
  let closing = false;

  async function connect() {
    if (!rabbitmqUrl || closing) return;
    try {
      const connection = await amqp.connect(rabbitmqUrl, { timeout: 3000 });
      connection.on('close', () => {
        conn = null;
        ch = null;
        if (!closing) setTimeout(() => void connect(), 3000).unref();
      });
      connection.on('error', (err) => logger.warn({ err: err.message }, 'RabbitMQ error'));
      const channel = await connection.createChannel();
      await channel.prefetch(10);
      await channel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
      await channel.assertExchange(DLX_EXCHANGE, 'topic', { durable: true });
      await channel.assertQueue(`${USER_QUEUE}.dlq`, { durable: true });
      await channel.bindQueue(`${USER_QUEUE}.dlq`, DLX_EXCHANGE, 'user.#');
      await channel.assertQueue(USER_QUEUE, {
        durable: true,
        deadLetterExchange: DLX_EXCHANGE,
        deadLetterRoutingKey: 'user.dlq',
      });
      await channel.bindQueue(USER_QUEUE, EVENTS_EXCHANGE, 'user.created');

      await channel.consume(USER_QUEUE, async (msg: ConsumeMessage | null) => {
        if (!msg) return;
        try {
          const envelope = JSON.parse(msg.content.toString('utf8')) as DomainEventEnvelope;
          await onEvent(envelope);
          channel.ack(msg);
        } catch (err) {
          logger.error({ err: (err as Error).message }, 'Failed processing user event; dead-lettering');
          channel.nack(msg, false, false);
        }
      });

      conn = connection;
      ch = channel;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'RabbitMQ consumer unavailable; retrying');
      if (!closing) setTimeout(() => void connect(), 5000).unref();
    }
  }

  if (rabbitmqUrl) void connect();

  return {
    isConnected: () => Boolean(ch),
    close: async () => {
      closing = true;
      await ch?.close().catch(() => {});
      await conn?.close().catch(() => {});
    },
  };
}
