import crypto from 'node:crypto';
import amqp, { type ConfirmChannel, type ChannelModel } from 'amqplib';
import type { Logger } from 'pino';

export const EVENTS_EXCHANGE = 'zippit.events';

export interface DomainEventEnvelope {
  eventId: string;
  eventType: string;
  eventVersion: string;
  occurredAt: string;
  correlationId: string;
  producer: string;
  payload: Record<string, unknown>;
}

export interface RabbitPublisher {
  publish: (eventType: string, correlationId: string, payload: Record<string, unknown>, eventId?: string) => Promise<void>;
  isConnected: () => boolean;
  close: () => Promise<void>;
}

export function createRabbitPublisher(
  rabbitmqUrl: string | undefined,
  producer: string,
  logger: Logger,
): RabbitPublisher {
  let connection: ChannelModel | null = null;
  let channel: ConfirmChannel | null = null;
  let closing = false;
  let connecting = false;

  async function ensureConnected(): Promise<ConfirmChannel | null> {
    if (!rabbitmqUrl || closing) return null;
    if (channel) return channel;
    if (connecting) return null;
    connecting = true;
    try {
      const conn = await amqp.connect(rabbitmqUrl, { timeout: 3000 });
      conn.on('error', (err) => {
        logger.warn({ err: err.message }, 'RabbitMQ connection error');
        channel = null;
      });
      conn.on('close', () => {
        channel = null;
        connection = null;
      });
      const ch = await conn.createConfirmChannel();
      await ch.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
      connection = conn;
      channel = ch;
      return ch;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'RabbitMQ unavailable; outbox retains pending events');
      return null;
    } finally {
      connecting = false;
    }
  }

  if (rabbitmqUrl) {
    void ensureConnected();
  }

  return {
    async publish(eventType, correlationId, payload, eventId = crypto.randomUUID()) {
      const ch = await ensureConnected();
      if (!ch) throw new Error('RabbitMQ channel unavailable');
      const envelope: DomainEventEnvelope = {
        eventId,
        eventType,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        correlationId,
        producer,
        payload,
      };
      await new Promise<void>((resolve, reject) => {
        ch.publish(
          EVENTS_EXCHANGE,
          eventType,
          Buffer.from(JSON.stringify(envelope)),
          { persistent: true, contentType: 'application/json', messageId: eventId, correlationId },
          (err) => (err ? reject(err) : resolve()),
        );
      });
    },
    isConnected() {
      return Boolean(channel);
    },
    async close() {
      closing = true;
      await channel?.close().catch(() => {});
      await connection?.close().catch(() => {});
      channel = null;
      connection = null;
    },
  };
}
