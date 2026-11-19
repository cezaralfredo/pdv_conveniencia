export const acknowledgeIFoodOrder = async (orderId: string, action: 'CONFIRM' | 'DISPATCH' | 'CANCEL') => {
  // Logic to notify iFood about status change
  console.log(`Notifying iFood: Order ${orderId} -> ${action}`);
};
