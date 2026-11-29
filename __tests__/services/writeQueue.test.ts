import { enqueueForResource } from '@/services/shared/writeQueue';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('enqueueForResource', () => {
  it('sérialise deux opérations sur la même clé', async () => {
    const order: string[] = [];
    const first = deferred<void>();

    const op1 = enqueueForResource('acc|href-1', async () => {
      order.push('op1:start');
      await first.promise;
      order.push('op1:end');
    });
    const op2 = enqueueForResource('acc|href-1', async () => {
      order.push('op2:start');
    });

    // op2 ne doit pas démarrer tant qu'op1 n'est pas terminée
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['op1:start']);

    first.resolve();
    await op1;
    await op2;
    expect(order).toEqual(['op1:start', 'op1:end', 'op2:start']);
  });

  it('des clés différentes restent concurrentes', async () => {
    const order: string[] = [];
    const gate = deferred<void>();

    const op1 = enqueueForResource('acc|href-1', async () => {
      order.push('op1:start');
      await gate.promise;
      order.push('op1:end');
    });
    const op2 = enqueueForResource('acc|href-2', async () => {
      order.push('op2:start');
    });

    await Promise.resolve();
    await Promise.resolve();
    // op2 démarre immédiatement : clé différente, pas de blocage
    expect(order).toContain('op2:start');
    expect(order).not.toContain('op1:end');

    gate.resolve();
    await op1;
    await op2;
  });

  it('un rejet n\'interrompt pas la chaîne suivante', async () => {
    const order: string[] = [];

    const op1 = enqueueForResource('acc|href-1', async () => {
      order.push('op1');
      throw new Error('network down');
    });
    const op2 = enqueueForResource('acc|href-1', async () => {
      order.push('op2');
    });

    await expect(op1).rejects.toThrow('network down');
    await op2;
    expect(order).toEqual(['op1', 'op2']);
  });

  it('la valeur de retour est propagée', async () => {
    const result = await enqueueForResource('acc|href-1', async () => 42);
    expect(result).toBe(42);
  });
});
