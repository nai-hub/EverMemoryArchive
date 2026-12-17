export default {
  modules: {
    Workbench: {
      create() {
        return {api: {main: {async handle() {return {body:{workbench:"ema-study"}}}}}};
      },
    },
  },
};
