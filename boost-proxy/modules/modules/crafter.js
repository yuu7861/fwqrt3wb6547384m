'use strict'

module.exports = {
  name: 'AutoCraftPickaxe',
  description: 'Automatically crafts a wooden pickaxe upon opening a workbench',

  onPlayer(player) {
    player._craftingReqId = 1

    player.on('container_open', (packet) => {
      if (packet.window_type !== 1 && packet.window_type !== 'workbench') return

      const reqId = player._craftingReqId++
      const craftPacket = {
        requests: [
          {
            request_id: reqId,
            actions: [
              {
                type_id: 'take',
                count: 3,
                source: { type: 'crafting_input', slot: 0 },
                destination: { type: 'drop' }
              },
              {
                type_id: 'take',
                count: 2,
                source: { type: 'crafting_input', slot: 1 },
                destination: { type: 'drop' }
              },
              {
                type_id: 'craft_recipe',
                recipe_network_id: 142,
                times_crafted: 1
              },
              {
                type_id: 'create',
                slot: -4,
                item: {
                  runtime_id: 298,
                  count: 1,
                  stack_id: 1
                }
              }
            ],
            filter_strings: [],
            text_filtering_origin: 0
          }
        ]
      }

      try {
        player.upstream.queue('item_stack_request', craftPacket)
      } catch (e) {}
    })
  },

  onEnable(relay) {}
}