Component({
  properties: {
    error: { type: Object, value: {} },
  },

  methods: {
    onRetry() {
      this.triggerEvent('retry');
    },
  },
});
