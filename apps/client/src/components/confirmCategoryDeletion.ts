import type { Category } from '@gusvoice/shared';
import { api } from '../api';
import { confirmAction } from '../confirm';
import { useStore } from '../store';
import { toastError } from '../toast';

export function confirmCategoryDeletion(category: Category) {
  const { bootstrap, instanceEpoch, user } = useStore.getState();
  if (bootstrap?.server.id !== category.serverId) return;
  const current = bootstrap.categories.find((entry) => entry.id === category.id);
  if (!current) return;

  const channelCount = bootstrap.channels.filter((channel) => channel.categoryId === current.id).length;
  const sameSession = () => {
    const state = useStore.getState();
    return state.instanceEpoch === instanceEpoch && state.user?.id === user?.id
      && state.bootstrap?.server.id === current.serverId;
  };
  return confirmAction({
    title: `Удалить категорию «${current.name}»?`,
    body: `Количество каналов в категории — ${channelCount}. Каналы останутся на сервере и перейдут в список без категории. Они потеряют унаследованные от категории правила. Проверьте, кому будут доступны эти каналы после удаления.`,
    tone: 'danger',
    confirmLabel: 'Удалить категорию',
    run: async () => {
      if (!sameSession()) {
        throw new Error('Сеанс изменился. Откройте настройки категории заново.');
      }
      await api.deleteCategory(current.id);
      try {
        if (sameSession()) {
          await useStore.getState().refreshBootstrap(current.serverId);
        }
      } catch {
        toastError('Категория удалена. Не удалось обновить список каналов.');
      }
    },
  });
}
